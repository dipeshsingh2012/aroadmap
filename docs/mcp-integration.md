# Model Context Protocol (MCP) Integration Guide

`aroadmap.dev` exposes a JSON-RPC 2.0 Model Context Protocol (MCP) server at **`/api/mcp`** (`aroadmap-mcp` v`2.0.0`, protocol version `2024-11-05`). It enables AI coding agents (Antigravity, Cursor, Claude Code) to manage roadmaps and living PRDs, and provides a bidirectional integration with **Agentic Fleet** for autonomous software delivery.

---

## Architecture Overview

```mermaid
sequenceDiagram
    participant Client as AI Client (Antigravity / Cursor / Claude)
    participant UI as aroadmap UI / REST API
    participant MCP as aroadmap /api/mcp
    participant DB as Neon Postgres (aroadmap schema)
    participant Fleet as Agentic Fleet MCP

    Client->>MCP: POST /api/mcp (initialize, tools/list, tools/call)
    MCP->>DB: Read / write initiatives & tenants
    MCP-->>Client: JSON-RPC 2.0 result

    UI->>MCP: PATCH initiative -> ready_for_dev / development (operator session)
    MCP->>Fleet: POST AROADMAP_MCP_URL_<TENANT> (trigger_agentic_fleet)
    Fleet-->>MCP: { status: "dispatching" | "queued" | ... }
    MCP->>DB: Record fleet_runs entry

    Fleet->>MCP: POST /api/mcp (report_fleet_status + Bearer token)
    MCP->>DB: Upsert fleet_runs & advance initiative stage
    MCP-->>Fleet: { status: "recorded", fleet_run }
```

### Key Implementation Files

| File | Responsibility |
| :--- | :--- |
| `app/api/mcp/route.ts` | HTTP `POST` handler, Bearer token checks for Fleet tools, JSON-RPC error wrapping |
| `lib/mcp-server.ts` | `MCPServerHandler` — tool schemas (`getTools`) and request dispatcher (`handleRequest`) |
| `lib/tenant-env.ts` | `tenantEnvironmentKey` helper for resolving per-tenant environment variables |
| `lib/operator-auth.ts` | HMAC-signed operator session cookies used when dispatching Fleet from the UI/REST API |
| `lib/db/index.ts` | `RoadmapRepository` — Postgres persistence and `reportFleetStatus` state machine |
| `app/api/tenants/[tenant]/initiatives/[id]/route.ts` | REST `PATCH` endpoint that triggers Fleet dispatch on stage transitions |

---

## Protocol & Transport

- **Endpoint:** `POST https://aroadmap.dev/api/mcp` (or `http://localhost:3000/api/mcp` locally)
- **Content-Type:** `application/json`
- **Protocol:** JSON-RPC 2.0, MCP version `2024-11-05`
- **Server Info:** `{ "name": "aroadmap-mcp", "version": "2.0.0" }`
- **Capabilities:** `{ "tools": {} }`

### Supported JSON-RPC Methods

| Method | Behavior |
| :--- | :--- |
| `initialize` | Returns `protocolVersion`, `serverInfo`, and `capabilities`. |
| `notifications/*` or `initialized` (without `id`) | Acknowledged with HTTP `204 No Content`. |
| `tools/list` | Returns all 12 declared tool definitions and JSON schemas. |
| `tools/call` | Executes `params.name` with `params.arguments`. |

### Response & Error Format

Successful `tools/call` responses include both standard MCP `content` and top-level structured fields:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "content": [{ "type": "text", "text": "..." }],
    "isError": false,
    "status": "success"
  }
}
```

When a tool throws an error during execution, the HTTP status is `200` with `result.isError: true` and `result.error`. Protocol-level and auth errors return JSON-RPC error objects:

| HTTP Status | JSON-RPC Code | Meaning |
| :--- | :--- | :--- |
| `400` | `-32700` | Malformed JSON or request parse error |
| `401` | `-32001` | Unauthorized `trigger_fleet_dispatch` or `report_fleet_status` call |
| `200` | `-32601` | Unknown JSON-RPC method or unknown tool name |

---

## Authentication & Environment Variables

Per-tenant environment variables are resolved via `tenantEnvironmentKey(prefix, tenantId)`, which uppercases `tenantId` and replaces any non-alphanumeric characters with `_` (for example, `rfpengine` → `RFPENGINE`, `acme-corp` → `ACME_CORP`).

| Environment Variable | Required For | Description |
| :--- | :--- | :--- |
| `DATABASE_URL` | All tools | Neon PostgreSQL connection string (`aroadmap` schema). |
| `AROADMAP_MCP_API_KEY` | Personal MCP clients | Full-access Bearer token for Antigravity, Cursor, and Claude Code (`initialize`, `tools/list`, and all tools). |
| `AROADMAP_MCP_URL_<TENANT>` | Outbound Fleet dispatch | Target Agentic Fleet MCP endpoint URL (e.g. `https://agentic-fleet.example.com/api/mcp`). |
| `AROADMAP_TRIGGER_TOKEN_<TENANT>` | Inbound `trigger_fleet_dispatch` & outbound Fleet dispatch | Shared Bearer token checked on `POST /api/mcp` for `trigger_fleet_dispatch` / `transition_initiative_stage` (`development`) and sent as `Authorization: Bearer ...` when calling Agentic Fleet. |
| `AROADMAP_TOKEN_<TENANT>` | Inbound `report_fleet_status` | Tenant-scoped Bearer token for reporting Fleet milestones/status back to `aroadmap`. |
| `AROADMAP_REPORT_TOKEN` | Inbound `report_fleet_status` (optional) | Tenant-neutral Bearer token accepted for `report_fleet_status` across any tenant. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `AUTH_SESSION_SECRET`, `ALLOWED_OWNER_EMAILS` | Web UI & REST API | Private Google SSO session auth protecting all pages and `/api/tenants/*` + `/api/ai/*` routes. |

### Authorization Rules on `POST /api/mcp`

Every `POST /api/mcp` request requires an `Authorization: Bearer <token>` header, validated using `crypto.timingSafeEqual`:

- **`AROADMAP_MCP_API_KEY`**: Authorized for all MCP methods (`initialize`, `tools/list`, `notifications/*`) and all tools.
- **`AROADMAP_TRIGGER_TOKEN_<TENANT>`**: Authorized for `trigger_fleet_dispatch` and `transition_initiative_stage` (when `stage === "development"`) for that tenant.
- **`AROADMAP_REPORT_TOKEN` / `AROADMAP_TOKEN_<TENANT>`**: Authorized **only** for `report_fleet_status`.
- Requests without a matching Bearer token return HTTP `401` with JSON-RPC error code `-32001`.

> **Security note:** Never place any of these tokens, passwords, or secrets in client-side browser code or tenant database metadata.

---

## Workflow Stages & Legacy Aliases

`aroadmap` defines 8 canonical SDLC stages (`CANONICAL_STAGES` in `lib/types.ts`) and accepts 4 legacy aliases for backward compatibility:

| Canonical Stage | Label | Legacy Alias(es) |
| :--- | :--- | :--- |
| `backlog` | Backlog / To do | `discovery`, `spec` |
| `ready_for_dev` | Ready for dev | `approved` |
| `design_approved` | Design approved | — |
| `in_development` | In development | `development` |
| `security_review` | Security review | — |
| `qa_review` | QA review | — |
| `code_review` | Code review | — |
| `shipped` | Shipped / Done | — |

---

## MCP Tool Reference

### Pillar 1: Creation

#### `create_initiative`
Creates a new roadmap initiative / living PRD and automatically computes its RICE score:
`score = (reach * impact * confidence) / (max(0.5, effort) * 100)`.

- **Required:** `title`
- **Optional:** `tenant_id` (default `"rfpengine"`), `summary`, `stage` (schema default `"backlog"`, runtime fallback `"discovery"`), `theme` (default `"Smart Ingestion"`), `priority` (`"P0 - Critical" | "P1 - High" | "P2 - Medium" | "P3 - Low"`, default `"P1 - High"`), `target_persona`, `quarter`, `problem_statement`, `user_story`, `success_metrics` (`string[]`), `acceptance_criteria` (`string[]`, Gherkin syntax), `technical_architecture`, `rice` (`{ reach, impact, confidence, effort }`), `tags` (`string[]`).

### Pillar 2: CRUD & Workflow

#### `get_initiative`
Retrieves the full living PRD and metadata for a single initiative.
- **Required:** `item_id`
- **Optional:** `tenant_id` (default `"rfpengine"`)

#### `list_initiatives`
Lists and filters initiatives for a tenant (ordered by `rice_score DESC, upvotes DESC, created_at DESC`).
- **Optional:** `tenant_id` (default `"rfpengine"`), `stage` (default `"all"`), `theme` (default `"all"`), `priority`, `search` (matches title, summary, target persona, and tags), `sort_by` (`"rice" | "upvotes" | "created"`).

#### `update_initiative`
Applies partial updates to an existing initiative and recalculates `rice.score` if `rice` fields change.
- **Required:** `item_id`, `updates` (object with any initiative fields)
- **Optional:** `tenant_id` (default `"rfpengine"`)
- **Restriction:** Setting `updates.stage = "development"` is rejected with an error; use `transition_initiative_stage` instead so Agentic Fleet is dispatched properly.

#### `transition_initiative_stage`
Moves an initiative to a target stage.
- **Required:** `item_id`, `stage`
- **Optional:** `tenant_id` (default `"rfpengine"`), `quarter`, `feedback`, `event_type` (`"mcp_start_dev" | "mcp_initiative" | "fleet_trigger"`, default `"mcp_start_dev"`), `request_id` (idempotency key).
- **Behavior when `stage === "development"`:**
  - If already in `development` or `in_development`, returns `status: "already_in_development"` without dispatching a duplicate run.
  - Requires the current stage to be `approved` or `ready_for_dev`.
  - Internally invokes `trigger_fleet_dispatch` before updating the initiative stage.

#### `delete_initiative`
Permanently deletes an initiative from the tenant's backlog.
- **Required:** `item_id`
- **Optional:** `tenant_id` (default `"rfpengine"`)

### Pillar 3: Releases & Changelog

#### `generate_release_notes`
Synthesizes publication-ready Markdown release notes grouped by `theme`.
- **Optional:** `tenant_id` (default `"rfpengine"`), `version` (default `"v1.0.0"`), `quarter`, `item_ids` (`string[]`; if omitted, uses all initiatives in stage `"shipped"`).
- **Note:** Returns the generated Markdown directly in `result.content[0].text` and `result.markdown`.

#### `publish_release`
Marks the specified initiatives as `stage: "shipped"` and `quarter: "Shipped (<version>)"`.
- **Required:** `version`, `item_ids` (`string[]`)
- **Optional:** `tenant_id` (default `"rfpengine"`), `pr_url`, `release_summary`

### Agentic Fleet Orchestration

#### `trigger_fleet_dispatch` *(Bearer auth required)*
Dispatches an approved / ready-for-dev initiative to the tenant's Agentic Fleet MCP server.
- **Required:** `tenant_id`, `initiative_id`
- **Optional:** `event_type` (`"mcp_start_dev" | "mcp_initiative" | "fleet_trigger"`, default `"mcp_start_dev"`), `request_id` (UUID generated if omitted).
- **Preconditions:**
  - Initiative must exist and be in stage `approved` or `ready_for_dev`.
  - Tenant must have `github_repo` configured in `aroadmap.tenants`.
  - `AROADMAP_MCP_URL_<TENANT>` and `AROADMAP_TRIGGER_TOKEN_<TENANT>` must be set.

#### `report_fleet_status` *(Bearer auth required)*
Records an Agentic Fleet run status or milestone event in `aroadmap.fleet_runs` and advances the initiative's stage forward when applicable.
- **Required:** `tenant_id`, `initiative_id`, `request_id`, `status`
- **Accepted `status` values:** `accepted`, `queued`, `running`, `succeeded`, `failed`, `cancelled`, plus aliases `in_progress` (→ `running`), `completed` (→ `succeeded`), `blocked` (→ `failed`).
- **Optional:** `milestone`, `github_repository`, `github_run_id`, `github_run_attempt`, `run_url`, `pr_url`, `conclusion`, `error_summary`.

### Legacy & Diagnostics

#### `manage_roadmap`
Legacy alias supporting `action: "list" | "get" | "update"` with `tenant_id`, `item_id`, `stage`, and `theme`.

#### `get_cloud_diagnostics`
Returns platform health, database engine/schema info (`aroadmap`), and active tenant count.
- **Optional:** `service_name` (default `"all"`)

---

## Agentic Fleet Bidirectional Flow

### 1. Outbound Dispatch (`aroadmap` → Agentic Fleet)

When triggered (via `trigger_fleet_dispatch`, `transition_initiative_stage` to `development`, or the UI/REST `PATCH /api/tenants/[tenant]/initiatives/[id]` with `stage: "ready_for_dev"` or `"development"`), `aroadmap` sends a `POST` request with a **20-second timeout** to `AROADMAP_MCP_URL_<TENANT>`:

```json
{
  "jsonrpc": "2.0",
  "id": "<request_id>",
  "method": "tools/call",
  "params": {
    "name": "trigger_agentic_fleet",
    "arguments": {
      "request_id": "<request_id>",
      "tenant_id": "rfpengine",
      "initiative_id": "init-123",
      "event_type": "mcp_start_dev",
      "title": "Initiative title",
      "task": "Summary / Problem / User story / Technical architecture / Acceptance criteria",
      "acceptance_criteria": ["Given ... When ... Then ..."],
      "github_repository": "owner/repo",
      "source": "aroadmap"
    }
  }
}
```

- **Accepted response statuses from Fleet:** `dispatching`, `queued`, `running`, `succeeded`, `failed`, `cancelled` (`dispatching` is stored as `accepted` in `aroadmap.fleet_runs`).
- **UI/REST rollback:** On `PATCH /api/tenants/[tenant]/initiatives/[id]` with `stage: "ready_for_dev"`, if Fleet dispatch fails, the initiative's stage and quarter are automatically rolled back and HTTP `409` is returned.

### 2. Inbound Status & Milestone Sync (Agentic Fleet → `aroadmap`)

`report_fleet_status` enforces idempotency and monotonic state transitions per `request_id`:

- **Status progression:** `accepted` (0) → `queued` (1) → `running` (2) → `succeeded` / `failed` / `cancelled` (3).
  - Out-of-order older status updates are ignored safely (returns existing row).
  - Conflicting transitions out of a terminal status fail with an error.
  - Reusing a `request_id` for a different tenant or initiative is rejected.
- **Forward-only milestone-to-stage mapping:**

| Fleet `milestone` | Target Initiative Stage | Target Quarter |
| :--- | :--- | :--- |
| `design_approved` | `design_approved` | `In Development` |
| `dev_started` | `in_development` | `In Development` |
| `security_started` | `security_review` | `In Development` |
| `qa_started` | `qa_review` | `In Development` |
| `review_started` | `code_review` | `In Development` |
| `merged` | `shipped` | `Shipped` |

If no `milestone` is provided and `status` normalizes to `running`, initiatives currently in `approved` or `ready_for_dev` are automatically moved to `in_development`. Stages never move backward.

---

## Client Configuration & Examples

### Google Antigravity (`~/.gemini/config/mcp_config.json`)

For a full step-by-step setup and verification walkthrough, see the [Antigravity Integration Guide](./antigravity-integration.md).

```json
{
  "mcpServers": {
    "aroadmap": {
      "url": "https://aroadmap.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_AROADMAP_MCP_API_KEY"
      }
    }
  }
}
```

### Cursor IDE

```json
{
  "mcpServers": {
    "aroadmap-hub": {
      "type": "sse",
      "url": "https://aroadmap.dev/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_AROADMAP_MCP_API_KEY"
      }
    }
  }
}
```

### Claude Code CLI

```bash
claude mcp add aroadmap https://aroadmap.dev/api/mcp \
  --header "Authorization: Bearer YOUR_AROADMAP_MCP_API_KEY" \
  --header "X-Tenant-ID: rfpengine"
```

### Direct `curl` Examples

**Initialize & list tools:**

```bash
curl -s -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

**List initiatives for a tenant:**

```bash
curl -s -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "list_initiatives",
      "arguments": {
        "tenant_id": "rfpengine",
        "stage": "all"
      }
    }
  }'
```

**Report a Fleet milestone (authenticated):**

```bash
curl -s -X POST https://aroadmap.dev/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $AROADMAP_TOKEN_RFPENGINE" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "report_fleet_status",
      "arguments": {
        "tenant_id": "rfpengine",
        "initiative_id": "init-123",
        "request_id": "req-uuid-1",
        "status": "in_progress",
        "milestone": "pr_opened",
        "pr_url": "https://github.com/owner/repo/pull/42"
      }
    }
  }'
```

---

## Testing & Verification

Run the MCP and Fleet integration test scripts from the repository root:

```bash
# Full MCP tool suite (requires DATABASE_URL)
npx tsx scripts/test-mcp-suite.ts

# Stage normalization, tenant stages, and report_fleet_status schema checks
npx tsx scripts/test-stages-and-milestones.ts

# Operator auth + Fleet dispatch & rollback on PATCH /api/tenants/[tenant]/initiatives/[id]
npx tsx scripts/test-fleet-start.ts
```
