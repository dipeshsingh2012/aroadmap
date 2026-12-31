# GitHub Integration Architecture

`aroadmap.dev` manages GitHub interactions on behalf of each tenant so tenants only interact with `aroadmap` — never with Agentic Fleet URLs, server `.env` files, or manual webhook wiring.

This document covers both supported architecture options:
- **Option A (Implemented):** Per-tenant encrypted GitHub Personal Access Token (BYOT) configured in the `aroadmap` UI.
- **Option B (Planned Upgrade):** Official `aroadmap` GitHub App with 1-click repository installation (`installation_id`).

---

## Option A: Per-Tenant Encrypted GitHub Token *(Implemented)*

### How It Works
1. In a tenant's **GitHub Settings** modal (accessible from the board header) or during onboarding, the tenant enters:
   - **GitHub Repository** (`owner/repo`, e.g. `dipeshsingh2012/CLIFF` — full URLs are automatically normalized)
   - **GitHub Token** (Fine-Grained PAT with **Contents: Read & Write** on that repository)
2. **Test Connection (`POST /api/tenants/[tenant]/github/test`):**
   - Verifies the token against `GET https://api.github.com/repos/{owner}/{repo}`.
   - Checks push/write permissions and whether `.github/workflows/agentic-sdlc.yml` exists in the repository.
3. **Encrypted Storage (`PATCH /api/tenants/[tenant]/github`):**
   - The server encrypts the token with **AES-256-GCM** (random 12-byte IV + 16-byte auth tag) in `lib/crypto.ts` using a 32-byte key derived from `AROADMAP_ENCRYPTION_KEY` (or `AUTH_SESSION_SECRET` fallback).
   - Stores ciphertext in `aroadmap.tenants.github_token_encrypted`.
   - The raw or encrypted token is **never** returned by `GET /api/tenants` or `GET /api/tenants/[tenant]` — only `github_connected: boolean` is exposed to the UI.
4. **Dispatch (`trigger_fleet_dispatch`):**
   - **Centralized Runner Mode (Recommended — zero setup in tenant repos):**
     - Set `AROADMAP_FLEET_REPO=dipeshsingh2012/agentic-fleet` and `AROADMAP_GITHUB_TOKEN` once on `aroadmap`.
     - When **Approve & Start Dev** is clicked on any tenant (e.g. `CLIFF`), `aroadmap` dispatches `repository_dispatch` (`event_type: "mcp_start_dev"`) to `AROADMAP_FLEET_REPO` with `client_payload.github_repository = "dipeshsingh2012/CLIFF"`.
     - `agentic-fleet/.github/workflows/central-dispatch.yml` checks out `CLIFF`, runs the 5-agent SDLC using central secrets (`GEMINI_API_KEY`, `FLEET_GITHUB_TOKEN`, `AROADMAP_REPORT_TOKEN`), opens the PR on `CLIFF`, and reports milestones back to `aroadmap`.
     - Tenant repos require **zero workflows, zero LLM keys, and zero callback tokens**.
   - **Per-Repo Direct Mode (when `AROADMAP_FLEET_REPO` is unset):**
     - Resolves the GitHub token from the tenant's decrypted `github_token_encrypted` (falling back to `AROADMAP_GITHUB_TOKEN`) and dispatches directly to `POST https://api.github.com/repos/{owner}/{repo}/dispatches`.

### Security Model
- **Encryption at rest:** AES-256-GCM with per-value random IV (`v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`).
- **Least privilege:** Each tenant's Fine-Grained PAT can be scoped to a single repository with only `Contents: Read & Write`.
- **Rotation & disconnect:** Tenants can rotate or clear their stored token at any time from the GitHub Settings modal (`clear_token: true`).

---

## Option B: Official `aroadmap` GitHub App *(Future Upgrade)*

When opening `aroadmap` to external multi-tenant organizations, a GitHub App eliminates manual PAT creation and expiration:

### Flow
1. Register a single **aroadmap GitHub App** in GitHub Developer Settings with:
   - Repository permissions: **Contents: Read & Write**, **Actions: Read**, **Pull Requests: Read**
   - Setup/Callback URL: `https://aroadmap.dev/api/github/app/callback`
2. Store platform credentials once on `aroadmap`:
   - `GITHUB_APP_ID`
   - `GITHUB_APP_PRIVATE_KEY`
   - `GITHUB_APP_SLUG` (e.g. `aroadmap-dev`)
3. Tenant clicks **Install GitHub App** in the UI → selects their repo(s) on GitHub → GitHub redirects back with `installation_id`.
4. `aroadmap` stores `github_installation_id` on `aroadmap.tenants`.
5. On **Approve & Start Dev**, `aroadmap` signs a short-lived App JWT, calls `POST /app/installations/{installation_id}/access_tokens` to mint a 1-hour installation token, and fires `repository_dispatch`.

### Comparison

| Dimension | Option A (Encrypted PAT) | Option B (GitHub App) |
| :--- | :--- | :--- |
| Setup effort | Immediate (no GitHub App registration) | One-time GitHub App registration |
| Tenant UX | Paste repo + PAT, click Test & Save | 1-click GitHub OAuth install |
| Token rotation | Manual when PAT expires | Automatic (1-hour minted tokens) |
| Repo isolation | Fine-Grained PAT per repo | Native GitHub installation scoping |
| Upgrade path | `trigger_fleet_dispatch` simply checks `github_installation_id` before `github_token_encrypted` | Seamless drop-in alongside Option A |
