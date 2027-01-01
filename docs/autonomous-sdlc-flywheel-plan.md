# Autonomous SDLC Flywheel Plan (`aroadmap` + `agentic-fleet` + `fleet-cortex`)

This plan combines the 3-repo architecture (`aroadmap`, `agentic-fleet`, `fleet-cortex`) with the highest-leverage engineering patterns from **CodeRabbit**:
1. **Zero-config GitHub App onboarding** (no PATs, no secrets, no workflow files in tenant repos).
2. **Containerized GCP Cloud Run Jobs execution** with real repo build/test verification before opening a PR.
3. **Structured PR walkthroughs** mapping PRD acceptance criteria -> changed files -> test evidence.
4. **Interactive PR review loop** (comment on a PR -> incremental fix commit on the same branch).
5. **Closed-loop `fleet-cortex` learnings memory** (every PR review comment and human diff makes future runs smarter).

---

## 1. Target Architecture

```mermaid
flowchart TB
    subgraph TenantRepos ["Tenant Repositories (Zero Config / Zero Secrets)"]
        CLIFF["dipeshsingh2012/CLIFF"]
        Other["lecturescribe / rfpengine / ..."]
    end

    subgraph ControlPlane ["Control Plane: aroadmap.dev (Vercel + Neon Postgres)"]
        UI["Board UI + Learnings UI"]
        MCP["/api/mcp (Antigravity / AI Clients)"]
        GHApp["GitHub App OAuth + Webhook Receiver"]
        DB[("Neon Postgres\naroadmap.* + cortex.*")]
    end

    subgraph ExecutionPlane ["Execution Plane: GCP Cloud Run Jobs (agentic-fleet)"]
        Runner["Polyglot Sandbox Container\nPython 3.11 + Node 22 + Git"]
        Grounding["SymbolIndexer + Repo Tree"]
        Verify["Deterministic Gate\npytest / tsc / npm build / ruff"]
    end

    subgraph CognitivePlane ["Cognitive Plane: GCP Cloud Run Service (fleet-cortex)"]
        Enhance["POST /v1/enhance-prompt\nTop-K Repo Learnings + Anti-Patterns"]
        Learn["POST /v1/learn-feedback\nDistill PR Comments & Human Diffs"]
        Tune["Future: Vertex AI SFT / DPO"]
    end

    UI & MCP -->|"Approve & Start Dev"| GHApp
    GHApp -->|"Mint 1-hr Installation Token\nTrigger Cloud Run Job"| Runner
    Runner <-->|"Query / Ingest Learnings"| Enhance
    Runner --> Grounding --> Verify
    Verify -->|"Push Branch & Structured PR"| TenantRepos
    Runner -->|"Report Milestones"| MCP
    TenantRepos -->|"Webhooks:\nPR Comment / Review / Merge"| GHApp
    GHApp -->|"PR Fix Job (on @aroadmap / Request Changes)"| Runner
    GHApp -->|"Distill Learnings (on Review / Merge)"| Learn
    Enhance & Learn <--> DB
```

### Separation of Responsibilities

| Layer | Host | Owns | Does **Not** Own |
| :--- | :--- | :--- | :--- |
| **`aroadmap`** | Vercel + Neon | Strategy, PRDs, Google SSO, GitHub App auth & webhooks, run status, learnings management UI | Code execution, LLM coding prompts |
| **`agentic-fleet`** | GCP Cloud Run Jobs | Cloning repo, AST grounding, multi-agent coding, running tests/builds, opening/updating PRs | Long-term memory, tenant credentials |
| **`fleet-cortex`** | GCP Cloud Run Service | Retrieving repo/role learnings, distilling PR feedback into rules, storing trajectories for tuning | Git operations, UI |
| **Tenant Repos (`CLIFF`, etc.)** | GitHub | Application source code only | **Zero** workflows, **zero** PATs, **zero** LLM keys |

---

## 2. End-to-End Lifecycle Flows

### Flow A: Feature Delivery ("Approve & Start Dev")

```mermaid
sequenceDiagram
    participant U as Owner (aroadmap UI / Antigravity)
    participant A as aroadmap (Vercel)
    participant G as GitHub App API
    participant F as agentic-fleet (Cloud Run Job)
    participant C as fleet-cortex (Cloud Run)
    participant R as Tenant Repo (CLIFF)

    U->>A: Approve & Start Dev (Initiative + PRD)
    A->>G: Mint 1-hr Installation Token for CLIFF
    A->>F: Launch Cloud Run Job (mode=feature, PRD, token)
    F->>R: git clone (using 1-hr token)
    F->>C: POST /v1/enhance-prompt (repo=CLIFF, role=dev-agent)
    C-->>F: Top-K learned guidelines + anti-patterns
    F->>F: SymbolIndexer + 5-agent coding + local pytest/npm build
    Note over F: Self-heal up to 2x if build/tests fail
    F->>R: Push feat/<id> branch & open Structured PR
    F->>A: report_fleet_status (pr_url, milestones, cost)
```

### Flow B: Interactive PR Review & Learning Flywheel

```mermaid
sequenceDiagram
    participant U as Owner (GitHub PR Review)
    participant R as Tenant Repo (CLIFF)
    participant A as aroadmap Webhook
    participant F as agentic-fleet (Cloud Run Job)
    participant C as fleet-cortex (Cloud Run)

    U->>R: Leave PR review comment / Request Changes
    R->>A: Webhook (pull_request_review_comment / review)
    A->>A: Verify HMAC-SHA256 & ignore bot's own comments
    par Capture Learning
        A->>C: POST /v1/learn-feedback (comment, diff hunk, file path)
        C->>C: Distill rule & upsert into cortex.learnings
    and Remediate PR (if @aroadmap or changes_requested)
        A->>F: Launch Cloud Run Job (mode=pr_fix, pr_number, comment)
        F->>R: Checkout PR branch, apply fix, run tests, push commit
        F->>R: Reply to review thread with commit SHA & summary
    end

    U->>R: Merge PR
    R->>A: Webhook (pull_request.closed, merged=true)
    A->>C: POST /v1/learn-feedback (final human edits vs agent diff)
    A->>A: Auto-transition initiative stage -> shipped
```

---

## 3. Data Model Additions (Neon PostgreSQL)

All three systems share the Neon database with clean schema boundaries (`aroadmap` + `cortex`):

### `aroadmap.tenants` (additions)
```sql
ALTER TABLE aroadmap.tenants
  ADD COLUMN IF NOT EXISTS github_installation_id BIGINT,
  ADD COLUMN IF NOT EXISTS github_app_installed_at TIMESTAMPTZ;
```

### `aroadmap.fleet_runs` (additions)
```sql
ALTER TABLE aroadmap.fleet_runs
  ADD COLUMN IF NOT EXISTS execution_backend VARCHAR(32) DEFAULT 'github_actions', -- 'github_actions' | 'cloud_run'
  ADD COLUMN IF NOT EXISTS mode VARCHAR(32) DEFAULT 'feature',                     -- 'feature' | 'pr_fix'
  ADD COLUMN IF NOT EXISTS pr_number INTEGER,
  ADD COLUMN IF NOT EXISTS pr_url TEXT,
  ADD COLUMN IF NOT EXISTS branch_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS cloud_run_execution_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS remediation_count INTEGER DEFAULT 0;
```

### `cortex` Schema (new, for `fleet-cortex`)
```sql
CREATE SCHEMA IF NOT EXISTS cortex;
CREATE EXTENSION IF NOT EXISTS vector; -- Neon supports pgvector natively

CREATE TABLE cortex.learnings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id VARCHAR(64) NOT NULL,
  repository VARCHAR(255) NOT NULL,
  agent_role VARCHAR(64) NOT NULL,          -- 'dev-agent' | 'architect-agent' | 'security-agent' | 'all'
  kind VARCHAR(32) NOT NULL,                -- 'guideline' | 'anti_pattern' | 'convention'
  rule_text TEXT NOT NULL,
  file_pattern VARCHAR(255),                -- e.g. 'frontend/src/**' or NULL for repo-wide
  source_pr_number INTEGER,
  source_comment_url TEXT,
  confidence NUMERIC(3,2) DEFAULT 0.80,
  times_applied INTEGER DEFAULT 0,
  active BOOLEAN DEFAULT TRUE,
  embedding vector(768),                    -- Gemini text-embedding-004
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE cortex.trajectories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id VARCHAR(64) NOT NULL,
  repository VARCHAR(255) NOT NULL,
  pr_number INTEGER NOT NULL,
  initiative_id VARCHAR(128),
  outcome VARCHAR(32) NOT NULL,             -- 'merged' | 'closed_unmerged' | 'changes_requested'
  agent_diff TEXT,
  final_merged_diff TEXT,
  review_comments JSONB DEFAULT '[]',
  test_failures JSONB DEFAULT '[]',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
```

---

## 4. Phased Implementation Roadmap

### Phase 0: Close Current Loop & Fix First-PR Findings *(Next Session)*
Centralized runner PR creation on `dipeshsingh2012/CLIFF` is now verified (PR #1 opened), which surfaced 3 concrete bugs in `agentic-fleet` to fix before re-running:
- [x] In GitHub PAT settings (`FLEET_GITHUB_TOKEN`): enabled **Pull requests: Read & write** and **Issues: Read & write** (verified: PR #1 opened).
- [ ] **Fix `agentic-fleet` Gemini model priority & filtering:** Prioritize `gemini-3.8-flash` / `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` ahead of `gemma-4-*` (which hit 16k TPM `429` limits), and exclude `*-image` and retired `gemini-2.5-*` (`404`) models. Also update `aroadmap/app/api/ai/suggest-opportunity/route.ts` model list to include Gemini 3.x models.
- [ ] **Fix `agentic-fleet` polyglot dependency installation & remediation guardrails:** Auto-detect and install nested `backend/requirements.txt` (not just root `requirements.txt` / `package.json`) before running `pytest`, and prevent `dev-agent` remediation loops from inventing duplicate `backend/app/services/` paths or substituting hardcoded mock implementations.
- [ ] **Fix `AROADMAP_MCP_URL` 401 on redirect:** Set `AROADMAP_MCP_URL=https://www.aroadmap.dev/api/mcp` in `dipeshsingh2012/agentic-fleet` Actions Variables (and update the default in `central-dispatch.yml` / handle `aroadmap.dev` -> `www.aroadmap.dev` in `status_reporter.py`) so `httpx` does not strip the `Authorization` header on Vercel's 308 redirect.
- [ ] **Close draft PR #1 & delete branch on `CLIFF`** (do not merge — contains mocked `backend/app/services/ai_engine.py` from the panic loop), then re-run **Approve & Start Dev** on `custom-1798708622635-m1wy` to verify a clean PR + live milestone sync.
- [ ] Upgrade `agentic-fleet` PR body template to CodeRabbit-style structured walkthrough:
  - Executive summary
  - PRD Acceptance Criteria checklist (mapped to files)
  - File-by-file change table
  - Verification / test results
- [ ] Cleanup & push: delete `CLIFF/.github/workflows/agentic-sdlc.yml`; commit & push `aroadmap` UI fixes, `docs/autonomous-sdlc-flywheel-plan.md`, and `scripts/sync-vercel-env.sh`.

---

### Phase 1: Official `aroadmap` GitHub App *(Zero PATs + Webhooks)*
Replace manual PAT management with 1-click GitHub App installation and live webhook ingestion (extends Option B in [github-integration.md](./github-integration.md)).

**1. GitHub App Registration (one-time in GitHub Developer Settings):**
- Permissions: `Contents: Read & Write`, `Pull requests: Read & Write`, `Issues: Read & Write`, `Metadata: Read`.
- Events: `pull_request`, `pull_request_review`, `pull_request_review_comment`, `issue_comment`, `installation`.
- Callback URL: `https://www.aroadmap.dev/api/github/app/callback`
- Webhook URL: `https://www.aroadmap.dev/api/github/webhook`
- Env vars on `aroadmap` (Vercel + `.env`): `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`.

**2. Code Changes in `aroadmap`:**
- [ ] `lib/github-app.ts` *(new)*:
  - Sign RS256 App JWT (`iat`, `exp` 9 min, `iss = GITHUB_APP_ID`).
  - `mintInstallationToken(installationId, repos?)` -> short-lived 1-hour token.
  - `verifyWebhookSignature(rawBody, signatureHeader)` -> constant-time HMAC-SHA256 check.
- [ ] `app/api/github/app/callback/route.ts` *(new)*: receives `installation_id` + `state` (signed tenant ID), fetches installed repos, persists `github_installation_id` on `aroadmap.tenants`.
- [ ] `app/api/github/webhook/route.ts` *(new)*: verifies signature, ignores bot-authored events (preventing infinite loops), records PR metadata in `aroadmap.fleet_runs`, and dispatches downstream hooks (Phase 3).
- [ ] `components/GitHubSettingsModal.tsx`: add **Install GitHub App** primary button; keep encrypted PAT as secondary fallback.
- [ ] Run Neon migration adding `github_installation_id` and `fleet_runs` PR columns.

---

### Phase 2: Migrate `agentic-fleet` to GCP Cloud Run Jobs *(GCP Project: `agentic-fleet-519412`)*
Move execution off GitHub Actions runners onto a dedicated, polyglot GCP sandbox.

**1. Container & Sandbox (`agentic-fleet`):**
- [ ] `Dockerfile` *(new)*: base image with Python 3.11, Node 22, `git`, `ripgrep`, `ruff`, `pytest` (~400 MB slim image).
- [ ] `src/cloud_runner.py` *(new)*:
  - Reads job parameters from environment overrides (`TENANT_ID`, `INITIATIVE_ID`, `TARGET_REPO`, `MODE`, `PRD_JSON`, `PR_NUMBER`, `REVIEW_COMMENT`, `REQUEST_ID`).
  - Clones `TARGET_REPO` into `/tmp/workspace` using the minted 1-hour GitHub App token (never logged).
  - Supports two modes:
    - `mode=feature`: full 5-agent SDLC -> branch -> PR.
    - `mode=pr_fix`: checks out existing PR branch -> reads review thread + diff -> applies targeted fix -> pushes commit -> replies to PR comment.
- [ ] **Deterministic Verification Gate (`src/verifier.py`)**:
  - Auto-detects repo stack (`pyproject.toml`/`requirements.txt`, `package.json`, `go.mod`, etc.).
  - Installs deps and runs real checks (`pytest`, `tsc --noEmit`, `npm run build`, `ruff`).
  - On failure, feeds exact stderr back into `dev-agent` for up to **2 self-heal iterations** before pushing.

**2. GCP Infrastructure (`agentic-fleet-519412`):**
- [ ] Artifact Registry repo: `us-central1-docker.pkg.dev/agentic-fleet-519412/fleet/agentic-fleet-runner`
- [ ] Cloud Run Job: `agentic-fleet-runner` (2 vCPU, 4 GiB RAM, 15-min timeout, max retries = 0).
- [ ] GCP Secret Manager: store `GEMINI_API_KEY` and `AROADMAP_REPORT_TOKEN` (mounted as env secrets on the Cloud Run Job).
- [ ] Least-privilege Service Account (`aroadmap-dispatcher@agentic-fleet-519412.iam.gserviceaccount.com`) with `roles/run.invoker` + `roles/run.developer`.

**3. Dispatcher Switch in `aroadmap`:**
- [ ] `lib/cloud-run.ts` *(new)*: signs GCP Service Account JWT (works natively on Vercel Serverless) and calls `POST https://run.googleapis.com/v2/projects/agentic-fleet-519412/locations/us-central1/jobs/agentic-fleet-runner:run`.
- [ ] `lib/mcp-server.ts`: route `trigger_fleet_dispatch` via `FLEET_EXECUTION_BACKEND=cloud_run` (keeping `github_actions` as fallback until cutover).

---

### Phase 3: Activate `fleet-cortex` Closed-Loop Learning Flywheel
Turn `fleet-cortex` from architecture specs into a live, lean learning service on GCP Cloud Run.

**1. Build `fleet-cortex` MVP Service (`fleet-cortex/src/`):**
- [ ] `src/app.py` (FastAPI on port `8080`, deployed to GCP Cloud Run Service with `min-instances=0`):
  - `GET /health`
  - `POST /v1/enhance-prompt` — embeds task + repo context (`text-embedding-004`), queries top-K active rules from `cortex.learnings` (cosine similarity + repo/role match), returns `learned_guidelines[]` and `anti_patterns[]`.
  - `POST /v1/learn-feedback` — uses Gemini Flash to distill raw PR review comments, rejected diffs, or human-edited merged diffs into concise, deduplicated rules; upserts into `cortex.learnings` and logs raw trajectory in `cortex.trajectories`.
  - `GET /v1/learnings/{tenant_id}` & `PATCH/DELETE /v1/learnings/{id}` — management endpoints for `aroadmap` UI.
- [ ] Auth: Bearer token (`FLEET_CORTEX_API_KEY`) shared between `aroadmap`, `agentic-fleet`, and `fleet-cortex`.

**2. Wire the Closed Loop:**
- [ ] **`agentic-fleet` -> `fleet-cortex`:** Before `dev-agent` and `architect-agent` generate code, call `POST /v1/enhance-prompt` and inject returned learnings into the prompt context.
- [ ] **`aroadmap` Webhook -> `fleet-cortex` + `agentic-fleet`:**
  - On `pull_request_review_comment` / `pull_request_review` (`changes_requested`) or `@aroadmap` mention:
    1. Call `fleet-cortex /v1/learn-feedback` to extract any reusable rule.
    2. If `remediation_count < 3`, launch `agentic-fleet` Cloud Run Job in `mode=pr_fix`.
  - On `pull_request.closed` (`merged: true`):
    1. Fetch final diff vs agent's last commit; send to `fleet-cortex /v1/learn-feedback`.
    2. Auto-move initiative to `shipped` in `aroadmap`.
- [ ] **`aroadmap` Learnings UI:** Add a **Cortex Memory** drawer/tab per tenant showing every rule learned from PRs, with one-click toggle/edit/delete.

---

### Phase 4: Horizon 2 Scale & Model Tuning *(After 50–100+ Merged PRs)*
- [ ] **Cross-repo knowledge sharing:** Promote high-confidence rules (auth, security, Neon pooling) from single-repo to org-wide scope.
- [ ] **Flywheel Analytics in `aroadmap`:** Track First-Pass Merge Rate (FPMR), average review iterations per PR, and token/compute cost per PR.
- [ ] **Vertex AI SFT / DPO Export:** Export `cortex.trajectories` to GCS JSONL and run Vertex AI Gemini fine-tuning jobs as designed in `fleet-cortex/README.md`.

---

## 5. Security, Reliability & Cost Guardrails

| Risk | Guardrail |
| :--- | :--- |
| **Infinite webhook loops** | Ignore all webhook events where `sender.type === "Bot"` or `sender.login === "aroadmap-dev[bot]"`. |
| **Runaway PR fix costs** | Cap `remediation_count` at **3 per PR** in `aroadmap.fleet_runs` and enforce a **15-minute** Cloud Run Job timeout. |
| **Token leakage** | Installation tokens expire in 1 hour, are never stored in Neon, and are redacted from all logs. |
| **Untrusted code execution** | Each Cloud Run Job runs in an ephemeral, isolated container with no access to other tenants' repos or `aroadmap` DB. |
| **Idle GCP cost** | Cloud Run Jobs + Cloud Run Service (`min-instances=0`) scale to zero when idle — estimated cost is **< $5/month** at solo/small-team volume. |

---

## 6. Verification Plan

- **Phase 0:** `CLIFF` PR opens cleanly from `aroadmap`, displays structured PRD-to-diff walkthrough, and syncs live milestones with zero 401/403 errors.
- **Phase 1:** Installing the GitHub App on `CLIFF` saves `github_installation_id`, mints a 1-hour token, and receives a verified webhook payload on a test PR comment.
- **Phase 2:** Clicking **Approve & Start Dev** launches an `agentic-fleet-runner` Cloud Run Job execution, runs `CLIFF`'s real `pytest` / `npm run build` inside the container, and opens a passing PR.
- **Phase 3:** Leaving a review comment on a `CLIFF` PR triggers (1) a follow-up fix commit on the PR branch, (2) a new rule visible in `aroadmap`'s **Cortex Memory** panel, and (3) that rule appearing in the prompt logs of the next `CLIFF` initiative run.
