# Antigravity Integration Guide

This guide explains how to connect **Google Antigravity** (App, IDE, or CLI) to `aroadmap.dev` via its Streamable HTTP MCP server (`/api/mcp`), so Antigravity can read and manage your roadmaps, living PRDs, release notes, and Agentic Fleet dispatches natively.

---

## 1. Prerequisites

Ensure `AROADMAP_MCP_API_KEY` is configured in your `aroadmap` environment:

- **Local dev:** `/home/dipes/projects/aroadmap/.env`
- **Production (e.g. Vercel):** Project Environment Variables

Generate a strong key if you haven't already:

```bash
openssl rand -hex 32
```

> Every request to `POST /api/mcp` requires `Authorization: Bearer <AROADMAP_MCP_API_KEY>`. Requests without it return HTTP `401` (`-32001`).

---

## 2. Configure Antigravity (`mcp_config.json`)

Edit your global Antigravity MCP configuration file at:

```
~/.gemini/config/mcp_config.json
```

*(You can also package this inside an Antigravity plugin at `plugins/<plugin_name>/mcp_config.json`.)*

### Production Configuration (`https://aroadmap.dev/api/mcp`)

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

### Local Development Configuration (`http://localhost:3000/api/mcp`)

If you want to connect Antigravity to your local `npm run dev` server:

```json
{
  "mcpServers": {
    "aroadmap-local": {
      "url": "http://localhost:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_AROADMAP_MCP_API_KEY"
      }
    }
  }
}
```

> **Multi-tenant usage:** Because `aroadmap` serves all your tenants (`cliff`, `rfpengine`, `lecturescribe`, `agenticfleet`, etc.) from the same `/api/mcp` endpoint, you only need **one** `aroadmap` server entry. Pass `tenant_id` (e.g. `"cliff"`, `"rfpengine"`) in tool calls — or tell Antigravity which tenant you're working on in your prompt.

---

## 3. Reload & Verify in Antigravity

After saving `~/.gemini/config/mcp_config.json`, reload or inspect the server:

- **Antigravity App:** Open **Plugins** in the left sidebar → **Installed** → **MCP Servers** *(switch **Settings → General → Interface Layout** to **Software Engineering** if MCP Servers is hidden)*. Confirm `aroadmap` appears as connected with its 12 tools.
- **Antigravity CLI:** Run `/mcp` to inspect or restart the `aroadmap` server.
- **Antigravity IDE / Extension:** Click **...** → **MCP Servers** in the side panel.

Once connected, Antigravity automatically discovers all 12 tools:
`create_initiative`, `update_initiative`, `transition_initiative_stage`, `get_initiative`, `list_initiatives`, `delete_initiative`, `generate_release_notes`, `publish_release`, `trigger_fleet_dispatch`, `report_fleet_status`, `manage_roadmap`, and `get_cloud_diagnostics`.

---

## 4. Example Prompts to Test

Try these in a new Antigravity conversation once `aroadmap` is connected:

- **Health check:**
  > "Run `get_cloud_diagnostics` on the `aroadmap` MCP server."
- **List a tenant's roadmap:**
  > "List all initiatives in `aroadmap` for tenant `cliff`."
- **Draft a living PRD:**
  > "Create a new P1 initiative in `aroadmap` for tenant `cliff` with a user story, Gherkin acceptance criteria, and RICE score."
- **Generate release notes:**
  > "Generate v1.2.0 release notes from shipped initiatives for `rfpengine` in `aroadmap`."

---

## 5. Troubleshooting

| Symptom | Likely Cause & Fix |
| :--- | :--- |
| `401 Unauthorized MCP request.` | `Authorization: Bearer ...` header is missing or does not match `AROADMAP_MCP_API_KEY` on the server. Restart `npm run dev` (or redeploy) after updating env vars. |
| Connection refused on `localhost:3000` | Start the local server first (`cd /home/dipes/projects/aroadmap && npm run dev`). |
| Server not showing up in Antigravity | Verify `~/.gemini/config/mcp_config.json` is valid JSON (no trailing commas) and reload via `/mcp` or **Plugins → Installed → MCP Servers**. |
| Wrong tenant returned | Specify `tenant_id` explicitly in your prompt (tools default to `"rfpengine"` when `tenant_id` is omitted). |

---

## Related Docs

- [MCP Integration Guide](./mcp-integration.md) — Full protocol specification, all 12 tool schemas, and Agentic Fleet bidirectional flow.
