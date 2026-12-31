# Initiative & Ticket Creation Lifecycle

This document explains how initiatives (living PRDs / tickets) are created, enriched, approved, and dispatched to Agentic Fleet in `aroadmap.dev` — and clearly defines **who generates the content** at each step.

---

## Who Generates the Content?

| Path | Entry Point | Who Drafts the Content? | What `aroadmap` Does |
| :--- | :--- | :--- | :--- |
| **MCP Tool Call** | `POST /api/mcp` (`create_initiative`) | **The Caller** (Antigravity, Cursor, Claude, or custom agent) | No LLM call. Applies fallback defaults for omitted fields, computes `rice.score`, and persists to `aroadmap.initiatives`. |
| **Web UI — Frame Opportunity / AI Polish** | `POST /api/ai/suggest-opportunity` → `POST /api/tenants/[tenant]/initiatives` | **Human + optional `aroadmap` AI helper** | Calls Gemini → OpenAI → built-in Continuous Discovery heuristics to draft/polish fields, then persists on save. |
| **Agentic Fleet Dispatch** | `PATCH .../initiatives/[id]` or `trigger_fleet_dispatch` | **Assembled by `aroadmap`** from the stored PRD | Concatenates `summary`, `problem_statement`, `user_story`, `technical_architecture`, and `acceptance_criteria` into a `task` prompt and dispatches to Agentic Fleet. |

---

## End-to-End Flow

```mermaid
flowchart TD
    subgraph Create ["1. Creation & Drafting"]
        A["AI Client (Antigravity / Cursor / Claude)"] -->|"Drafts full PRD fields<br/>calls create_initiative"| MCP["POST /api/mcp"]
        U["Web UI (Frame Opportunity / PRD Drawer)"] -->|"Optional AI Polish"| AI["POST /api/ai/suggest-opportunity<br/>(Gemini → OpenAI → Heuristics)"]
        AI --> UIAPI["POST / PATCH /api/tenants/[tenant]/initiatives"]
        U -->|"Manual save"| UIAPI
    end

    MCP --> DB[("Neon Postgres<br/>aroadmap.initiatives")]
    UIAPI --> DB

    subgraph Dispatch ["2. Approval & Autonomous Delivery"]
        DB -->|"Move to ready_for_dev / development"| Gate["trigger_fleet_dispatch<br/>(Assembles task from PRD fields)"]
        Gate -->|"POST trigger_agentic_fleet"| Fleet["Agentic Fleet MCP"]
        Fleet -->|"POST report_fleet_status<br/>(milestones: dev_started → merged)"| Sync["Forward-only Stage Sync"]
        Sync --> DB
    end

    subgraph Release ["3. Release & Changelog"]
        DB -->|"publish_release / generate_release_notes"| Changelog["Tenant Changelog & Markdown Notes"]
    end
```

---

## Path A: Creating Initiatives via MCP (`create_initiative`)

When an external agent calls `create_initiative` on `POST /api/mcp`, **`aroadmap` acts as a structured store, not an LLM generator**:

1. **Caller responsibility:** The calling agent is expected to synthesize and pass structured product fields:
   - `title` *(required)*
   - `summary` — 1–2 sentence executive summary
   - `problem_statement` — customer friction / "why"
   - `user_story` — `"As a [persona], when [trigger], I want [capability], so that [outcome]"`
   - `success_metrics` — measurable KPIs (`string[]`)
   - `acceptance_criteria` — testable Gherkin scenarios (`Given / When / Then`)
   - `technical_architecture` — implementation notes, schemas, and dependencies
   - `rice` — `{ reach, impact, confidence, effort }`
   - `tags`, `theme`, `priority`, `target_persona`, `stage`, `quarter`
2. **What `aroadmap` computes & defaults** (`lib/mcp-server.ts` & `lib/db/index.ts`):
   - Generates an ID (`custom-<timestamp>-<random>`) if none is provided.
   - Computes `rice.score = Number(((reach * impact * confidence) / (Math.max(0.5, effort) * 100)).toFixed(1))`.
   - Applies fallback defaults for omitted fields (`tenant_id`: `"rfpengine"`, `theme`: `"Smart Ingestion"`, `priority`: `"P1 - High"`, `target_persona`: `"Proposal Manager"`, `rice`: `{ reach: 50, impact: 3, confidence: 80, effort: 3, score: 40.0 }`).
   - Inserts into `aroadmap.initiatives` (composite PK: `tenant_id, id`).

> **Tip for AI callers:** Always pass `tenant_id` explicitly (e.g. `"cliff"`, `"rfpengine"`) and include concrete Gherkin `acceptance_criteria` + `technical_architecture`, since those exact fields become the engineering prompt when dispatched to Agentic Fleet.

---

## Path B: Creating & Polishing via the Web UI

1. **Opportunity Intake (`components/OpportunityModal.tsx`)** and **PRD Drawer (`components/PRDDrawer.tsx`)** let you draft or edit initiatives manually or click **AI Polish**.
2. **AI Suggestion Endpoint (`POST /api/ai/suggest-opportunity`):**
   - Protected by Google SSO session auth (`requireApiSession`).
   - Takes a seed (`title`, `persona`, `theme`, `situation`, `workaround`) and returns structured JTBD / Continuous Discovery fields (`title`, `persona`, `theme`, `priority`, `situation`, `workaround`, `outcome`, `hypothesis`, `tags`, `rice`).
   - **Provider fallback chain:**
     1. **Google Gemini** (`GEMINI_API_KEY` / `GOOGLE_API_KEY` / `GOOGLE_GENAI_API_KEY`)
     2. **OpenAI** (`OPENAI_API_KEY`, `gpt-4o-mini`)
     3. **Built-in Discovery Heuristics Engine** (offline deterministic fallback when no LLM key is set)
3. **Persistence:** Saving calls `POST /api/tenants/[tenant]/initiatives` (create) or `PATCH /api/tenants/[tenant]/initiatives/[id]` (update).

---

## Path C: Approval & Downstream Fleet Dispatch

Once a living PRD is ready for implementation:

1. **Triggering dispatch:**
   - **From Web UI:** Dragging a card to **Ready for dev** or clicking **Approve & Start Dev** in the PRD drawer calls `PATCH /api/tenants/[tenant]/initiatives/[id]` with `stage: "ready_for_dev"`. If Fleet dispatch fails, `aroadmap` rolls back the stage and returns HTTP `409`.
   - **From MCP:** Calling `transition_initiative_stage` (`stage: "development"`) or `trigger_fleet_dispatch` (requires initiative to be in `approved` or `ready_for_dev`).
2. **Task assembly (`lib/mcp-server.ts`):**
   `aroadmap` builds the `task` string sent to Agentic Fleet (`trigger_agentic_fleet`) directly from the stored initiative:
   ```text
   Summary: <initiative.summary>

   Problem: <initiative.problem_statement>

   User story: <initiative.user_story>

   Technical architecture: <initiative.technical_architecture>

   Acceptance criteria:
   - <criterion 1>
   - <criterion 2>
   ```
3. **Milestone progress sync:**
   As Agentic Fleet executes, it calls `report_fleet_status` on `/api/mcp` with milestones (`design_approved`, `dev_started`, `security_started`, `qa_started`, `review_started`, `merged`), advancing the card forward through the Kanban stages up to `shipped`.

---

## Related Docs

- [MCP Integration Guide](./mcp-integration.md) — Endpoint spec, Bearer auth, all 12 tools, and Fleet sync details.
- [Antigravity Integration Guide](./antigravity-integration.md) — Connecting Google Antigravity to `aroadmap`.
