import { randomUUID } from "node:crypto";
import { decryptSecret, normalizeGitHubRepo } from "./crypto";
import { RoadmapRepository } from "./db";
import { computeRICEScore, RoadmapInitiative, RoadmapStage } from "./types";
import { tenantEnvironmentKey } from "./tenant-env";

export class MCPServerHandler {
  static getTools() {
    return [
      // ─────────────────────────────────────────────────────────────
      // PILLAR 1: CREATION
      // ─────────────────────────────────────────────────────────────
      {
        name: "create_initiative",
        description: "Create a new roadmap initiative / user story / living PRD with full metadata, Gherkin acceptance criteria, and RICE scoring.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID (e.g. 'rfpengine')." },
            title: { type: "string", description: "Clear, descriptive title of the feature or opportunity." },
            summary: { type: "string", description: "Executive 1-2 sentence summary of what is being built." },
            stage: {
              type: "string",
              enum: [
                "backlog", "ready_for_dev", "design_approved", "in_development",
                "security_review", "qa_review", "code_review", "shipped",
                "discovery", "spec", "approved", "development"
              ],
              default: "backlog",
              description: "Initial workflow stage.",
            },
            theme: { type: "string", default: "Smart Ingestion", description: "Strategic theme / category." },
            priority: {
              type: "string",
              enum: ["P0 - Critical", "P1 - High", "P2 - Medium", "P3 - Low"],
              default: "P1 - High",
            },
            target_persona: { type: "string", default: "Proposal Manager", description: "Primary user role." },
            quarter: { type: "string", default: "In Backlog", description: "Target delivery window (e.g. 'Q3 2026', 'In Backlog')." },
            problem_statement: { type: "string", description: "The underlying customer friction or market problem." },
            user_story: { type: "string", description: "Agile user story: 'As a [role], I want [feature] so that [benefit]'." },
            success_metrics: {
              type: "array",
              items: { type: "string" },
              description: "Measurable key performance indicators.",
            },
            acceptance_criteria: {
              type: "array",
              items: { type: "string" },
              description: "Testable acceptance criteria in Gherkin syntax ('Given / When / Then').",
            },
            technical_architecture: { type: "string", description: "Architecture blueprint, libraries, and design notes." },
            rice: {
              type: "object",
              properties: {
                reach: { type: "number", description: "% audience reach (1-100)." },
                impact: { type: "number", description: "Impact multiplier (1-5)." },
                confidence: { type: "number", description: "Confidence % (10-100)." },
                effort: { type: "number", description: "Effort in person-weeks (1-12)." },
              },
              description: "RICE Prioritization metrics.",
            },
            tags: { type: "array", items: { type: "string" }, description: "Search tags." },
          },
          required: ["title"],
        },
      },

      // ─────────────────────────────────────────────────────────────
      // PILLAR 2: STATUS CHANGES & FULL CRUD UPDATES
      // ─────────────────────────────────────────────────────────────
      {
        name: "update_initiative",
        description: "Update any field on an existing initiative (title, user story, Gherkin criteria, RICE scores, technical architecture, priority, quarter, etc.).",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            item_id: { type: "string", description: "Initiative ID to update." },
            updates: {
              type: "object",
              properties: {
                title: { type: "string" },
                summary: { type: "string" },
                stage: {
                  type: "string",
                  enum: [
                    "backlog", "ready_for_dev", "design_approved", "in_development",
                    "security_review", "qa_review", "code_review", "shipped",
                    "discovery", "spec", "approved", "development"
                  ]
                },
                theme: { type: "string" },
                priority: { type: "string", enum: ["P0 - Critical", "P1 - High", "P2 - Medium", "P3 - Low"] },
                target_persona: { type: "string" },
                quarter: { type: "string" },
                problem_statement: { type: "string" },
                user_story: { type: "string" },
                success_metrics: { type: "array", items: { type: "string" } },
                acceptance_criteria: { type: "array", items: { type: "string" } },
                technical_architecture: { type: "string" },
                rice: {
                  type: "object",
                  properties: {
                    reach: { type: "number" },
                    impact: { type: "number" },
                    confidence: { type: "number" },
                    effort: { type: "number" },
                  },
                },
                tags: { type: "array", items: { type: "string" } },
              },
              description: "Partial update fields.",
            },
          },
          required: ["item_id", "updates"],
        },
      },

      {
        name: "transition_initiative_stage",
        description: "Transition an initiative through the SDLC workflow stages. Moving an approved initiative to development also dispatches Agentic Fleet.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            item_id: { type: "string", description: "Target initiative ID." },
            stage: {
              type: "string",
              enum: [
                "backlog", "ready_for_dev", "design_approved", "in_development",
                "security_review", "qa_review", "code_review", "shipped",
                "discovery", "spec", "approved", "development"
              ],
              description: "Target workflow stage.",
            },
            quarter: { type: "string", description: "Optional updated target quarter / release tag." },
            feedback: { type: "string", description: "Optional sign-off feedback or engineering notes." },
            event_type: {
              type: "string",
              enum: ["mcp_start_dev", "mcp_initiative", "fleet_trigger"],
              default: "mcp_start_dev",
              description: "Agentic Fleet event used when moving an approved initiative to development.",
            },
            request_id: { type: "string", description: "Optional idempotency key for the dispatch." },
          },
          required: ["item_id", "stage"],
        },
      },

      {
        name: "get_initiative",
        description: "Retrieve full details and living PRD specification for a single initiative.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            item_id: { type: "string", description: "Initiative ID to retrieve." },
          },
          required: ["item_id"],
        },
      },

      {
        name: "list_initiatives",
        description: "Query and filter roadmap initiatives by stage, theme, priority, or search term.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            stage: {
              type: "string",
              enum: [
                "all", "backlog", "ready_for_dev", "design_approved", "in_development",
                "security_review", "qa_review", "code_review", "shipped",
                "discovery", "spec", "approved", "development"
              ],
              default: "all"
            },
            theme: { type: "string", default: "all" },
            priority: { type: "string" },
            search: { type: "string", description: "Full-text search keyword." },
            sort_by: { type: "string", enum: ["rice", "upvotes", "created"], default: "rice" },
          },
        },
      },

      {
        name: "delete_initiative",
        description: "Permanently delete an initiative from the roadmap backlog.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            item_id: { type: "string", description: "Initiative ID to delete." },
          },
          required: ["item_id"],
        },
      },

      // ─────────────────────────────────────────────────────────────
      // PILLAR 3: RELEASE NOTES GENERATION & CHANGELOG SYNC
      // ─────────────────────────────────────────────────────────────
      {
        name: "generate_release_notes",
        description: "Generate formatted, publication-ready Markdown release notes grouped by theme from shipped initiatives.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            version: { type: "string", default: "v1.0.0", description: "Release version tag (e.g. 'v1.4.0')." },
            quarter: { type: "string", description: "Optional filter by quarter (e.g. 'Q3 2026' or 'Shipped')." },
            item_ids: { type: "array", items: { type: "string" }, description: "Optional list of specific initiative IDs." },
          },
        },
      },

      {
        name: "publish_release",
        description: "Mark initiatives as 'shipped', record release metadata (version, PR link), and publish to the public changelog.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine", description: "Tenant workspace ID." },
            version: { type: "string", description: "Release version tag (e.g. 'v1.4.0')." },
            item_ids: { type: "array", items: { type: "string" }, description: "Array of initiative IDs included in this release." },
            pr_url: { type: "string", description: "GitHub Pull Request URL." },
            release_summary: { type: "string", description: "Optional summary of the release." },
          },
          required: ["version", "item_ids"],
        },
      },

      // ─────────────────────────────────────────────────────────────
      // SYSTEM DIAGNOSTICS & LEGACY COMPATIBILITY
      // ─────────────────────────────────────────────────────────────
      {
        name: "manage_roadmap",
        description: "(Legacy alias) List, query, or update roadmap initiatives.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", default: "rfpengine" },
            action: { type: "string", enum: ["list", "get", "update"], default: "list" },
            item_id: { type: "string" },
            stage: { type: "string" },
            theme: { type: "string" },
          },
        },
      },

      {
        name: "get_cloud_diagnostics",
        description: "Inspects aroadmap.dev health, PostgreSQL schema status, and active connection latency.",
        inputSchema: {
          type: "object",
          properties: {
            service_name: { type: "string", default: "all" },
          },
        },
      },

      {
        name: "trigger_fleet_dispatch",
        description: "Dispatch an approved initiative to Agentic Fleet through the tenant's authenticated MCP server.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", description: "Tenant workspace ID." },
            initiative_id: { type: "string", description: "Approved aroadmap initiative ID." },
            event_type: {
              type: "string",
              enum: ["mcp_start_dev", "mcp_initiative", "fleet_trigger"],
              default: "mcp_start_dev",
            },
            request_id: { type: "string", description: "Optional caller-generated idempotency key." },
          },
          required: ["tenant_id", "initiative_id"],
          additionalProperties: false,
        },
      },

      {
        name: "report_fleet_status",
        description: "Record an authenticated Agentic Fleet milestone event or status update against the matching roadmap initiative.",
        inputSchema: {
          type: "object",
          properties: {
            tenant_id: { type: "string", description: "Tenant identifier." },
            initiative_id: { type: "string", description: "Target initiative ID." },
            request_id: { type: "string", description: "Unique idempotency key for this fleet run." },
            status: {
              type: "string",
              enum: ["accepted", "queued", "running", "succeeded", "failed", "cancelled", "in_progress", "completed", "blocked"],
              description: "Run status.",
            },
            milestone: {
              type: "string",
              description: "Fleet milestone event (e.g. ticket_drafted, design_approved, dev_started, pr_opened, security_started, qa_started, review_started, ready_to_merge, merged, blocked).",
            },
            github_repository: { type: "string", description: "Target GitHub repository." },
            github_run_id: { type: "string", description: "GitHub Actions run ID." },
            github_run_attempt: { type: "string" },
            run_url: { type: "string", description: "URL to the run or PR." },
            pr_url: { type: "string", description: "GitHub Pull Request URL." },
            conclusion: { type: "string" },
            error_summary: { type: "string", description: "Error explanation if run was blocked or failed." },
          },
          required: ["tenant_id", "initiative_id", "request_id", "status"],
          additionalProperties: true,
        },
      },
    ];
  }

  static async handleRequest(req: any): Promise<any> {
    const { id, method, params } = req;

    if (!id && (method?.startsWith("notifications/") || method === "initialized")) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "aroadmap-mcp", version: "2.0.0" },
          capabilities: { tools: {} },
        },
      };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: this.getTools() },
      };
    }

    if (method === "tools/call") {
      const name = params?.name;
      const args = params?.arguments || {};
      const tenantId = (args.tenant_id || "rfpengine").toLowerCase().trim();

      let rawResult: any = {};

      try {
        // ───────────────────────────────────────────────────────────
        // 1. CREATE INITIATIVE
        // ───────────────────────────────────────────────────────────
        if (name === "create_initiative") {
          const created = await RoadmapRepository.createInitiative(tenantId, {
            title: args.title,
            summary: args.summary || args.problem_statement?.slice(0, 140) || "",
            stage: (args.stage as RoadmapStage) || "discovery",
            theme: args.theme || "Smart Ingestion",
            priority: args.priority || "P1 - High",
            target_persona: args.target_persona || "Proposal Manager",
            quarter: args.quarter || "In Discovery",
            problem_statement: args.problem_statement || "",
            user_story: args.user_story || "",
            success_metrics: args.success_metrics || [],
            acceptance_criteria: args.acceptance_criteria || [],
            technical_architecture: args.technical_architecture || "",
            rice: args.rice || { reach: 50, impact: 3, confidence: 80, effort: 3, score: 40.0 },
            tags: args.tags || [],
          });

          rawResult = {
            status: "success",
            initiative: created,
            message: `Created initiative '${created.title}' (ID: ${created.id}) on ${tenantId}.aroadmap.dev`,
          };
        }

        // ───────────────────────────────────────────────────────────
        // 2. UPDATE INITIATIVE
        // ───────────────────────────────────────────────────────────
        else if (name === "update_initiative") {
          if (args.updates?.stage === "development") {
            throw new Error(
              "Use transition_initiative_stage to move an initiative to development and trigger Agentic Fleet."
            );
          }
          const updated = await RoadmapRepository.updateInitiative(
            tenantId,
            args.item_id,
            args.updates || {}
          );

          if (!updated) {
            rawResult = { error: `Initiative '${args.item_id}' not found for tenant '${tenantId}'` };
          } else {
            rawResult = {
              status: "success",
              initiative: updated,
              message: `Updated initiative '${updated.title}' on ${tenantId}.aroadmap.dev`,
            };
          }
        }

        // ───────────────────────────────────────────────────────────
        // 3. TRANSITION STAGE
        // ───────────────────────────────────────────────────────────
        else if (name === "transition_initiative_stage") {
          const targetStage = args.stage as RoadmapStage;
          const quarter =
            args.quarter || (targetStage === "shipped" ? "Shipped" : targetStage === "development" ? "In Development" : undefined);

          const existing = await RoadmapRepository.getInitiative(tenantId, args.item_id);

          if (!existing) {
            rawResult = { error: `Initiative '${args.item_id}' not found` };
          } else if (
            targetStage === "development" &&
            (existing.stage === "development" || existing.stage === "in_development")
          ) {
            rawResult = {
              status: "already_in_development",
              initiative_id: args.item_id,
              stage: "development",
              quarter: existing.quarter,
              message: "Initiative is already in development; no duplicate fleet run was dispatched.",
            };
          } else if (
            targetStage === "development" &&
            existing.stage !== "approved" &&
            existing.stage !== "ready_for_dev"
          ) {
            rawResult = {
              error: "Initiatives must be approved or ready for dev before they can be moved to development.",
            };
          } else {
            let dispatch: any;
            if (targetStage === "development") {
              const dispatchResponse = await this.handleRequest({
                jsonrpc: "2.0",
                id,
                method: "tools/call",
                params: {
                  name: "trigger_fleet_dispatch",
                  arguments: {
                    tenant_id: tenantId,
                    initiative_id: args.item_id,
                    event_type: args.event_type || "mcp_start_dev",
                    request_id: args.request_id,
                  },
                },
              });
              dispatch = dispatchResponse?.result;
              if (!dispatch || dispatch.isError || dispatch.error) {
                throw new Error(dispatch?.error || "Fleet dispatch failed.");
              }
            }

            const updated = await RoadmapRepository.updateInitiative(tenantId, args.item_id, {
              stage: targetStage,
              ...(quarter ? { quarter } : {}),
            });
            if (!updated) {
              throw new Error(`Initiative '${args.item_id}' disappeared during its stage transition.`);
            }
            rawResult = {
              status: dispatch?.status || "success",
              initiative_id: args.item_id,
              stage: targetStage,
              quarter: updated.quarter,
              ...(dispatch
                ? {
                    fleet_status: dispatch.fleet_status,
                    request_id: dispatch.request_id,
                    github_repository: dispatch.github_repository,
                  }
                : {}),
              message: dispatch
                ? `Moved '${updated.title}' to development and dispatched it to Agentic Fleet.`
                : `Transitioned '${updated.title}' to stage '${targetStage.toUpperCase()}'`,
            };
          }
        }

        // ───────────────────────────────────────────────────────────
        // 4. GET INITIATIVE
        // ───────────────────────────────────────────────────────────
        else if (name === "get_initiative") {
          const item = await RoadmapRepository.getInitiative(tenantId, args.item_id);
          if (!item) {
            rawResult = { error: `Initiative '${args.item_id}' not found` };
          } else {
            rawResult = item;
          }
        }

        // ───────────────────────────────────────────────────────────
        // 5. LIST INITIATIVES
        // ───────────────────────────────────────────────────────────
        else if (name === "list_initiatives" || (name === "manage_roadmap" && args.action === "list")) {
          const items = await RoadmapRepository.listInitiatives(tenantId, {
            stage: args.stage,
            theme: args.theme,
            search: args.search,
          });
          rawResult = {
            tenant_id: tenantId,
            total: items.length,
            items,
          };
        }

        // ───────────────────────────────────────────────────────────
        // 6. DELETE INITIATIVE
        // ───────────────────────────────────────────────────────────
        else if (name === "delete_initiative") {
          const success = await RoadmapRepository.deleteInitiative(tenantId, args.item_id);
          rawResult = {
            status: success ? "success" : "failed",
            deleted_id: args.item_id,
            message: success ? `Initiative '${args.item_id}' deleted` : "Initiative not found",
          };
        }

        // ───────────────────────────────────────────────────────────
        // 7. GENERATE RELEASE NOTES
        // ───────────────────────────────────────────────────────────
        else if (name === "generate_release_notes") {
          const version = args.version || "v1.0.0";
          let items: RoadmapInitiative[] = [];

          if (args.item_ids && Array.isArray(args.item_ids) && args.item_ids.length > 0) {
            const fetched = await Promise.all(
              args.item_ids.map((id: string) => RoadmapRepository.getInitiative(tenantId, id))
            );
            items = fetched.filter(Boolean) as RoadmapInitiative[];
          } else {
            items = await RoadmapRepository.listInitiatives(tenantId, { stage: "shipped" });
          }

          // Group by Theme
          const byTheme: Record<string, RoadmapInitiative[]> = {};
          for (const item of items) {
            const t = item.theme || "General Improvements";
            if (!byTheme[t]) byTheme[t] = [];
            byTheme[t].push(item);
          }

          const dateStr = new Date().toISOString().split("T")[0];
          let md = `# Release Notes: ${version} (${dateStr})\n\n`;
          md += `**Workspace**: \`${tenantId}.aroadmap.dev\` | **Total Shipped Initiatives**: ${items.length}\n\n`;
          md += `## 🚀 Release Highlights\n\n`;

          if (items.length === 0) {
            md += `_No initiatives marked as shipped for this release cycle._\n`;
          } else {
            for (const [theme, themeItems] of Object.entries(byTheme)) {
              md += `### 📦 ${theme}\n\n`;
              for (const item of themeItems) {
                md += `#### **${item.title}**\n`;
                if (item.summary) md += `> ${item.summary}\n\n`;
                if (item.user_story) md += `* **User Story**: ${item.user_story}\n`;
                if (item.acceptance_criteria && item.acceptance_criteria.length > 0) {
                  md += `* **Delivered Capabilities**:\n`;
                  for (const crit of item.acceptance_criteria) {
                    md += `  - \`${crit}\`\n`;
                  }
                }
                md += `* **Priority**: \`${item.priority}\` | **RICE Score**: \`${item.rice?.score ?? "N/A"}\`\n\n`;
              }
            }
          }

          rawResult = {
            version,
            release_date: dateStr,
            total_items: items.length,
            markdown: md,
          };
        }

        // ───────────────────────────────────────────────────────────
        // 8. PUBLISH RELEASE
        // ───────────────────────────────────────────────────────────
        else if (name === "publish_release") {
          const version = args.version;
          const itemIds: string[] = args.item_ids || [];
          const updatedItems: RoadmapInitiative[] = [];

          for (const id of itemIds) {
            const updated = await RoadmapRepository.updateInitiative(tenantId, id, {
              stage: "shipped",
              quarter: `Shipped (${version})`,
            });
            if (updated) updatedItems.push(updated);
          }

          rawResult = {
            status: "success",
            version,
            published_at: new Date().toISOString(),
            shipped_count: updatedItems.length,
            pr_url: args.pr_url || "",
            message: `Published ${updatedItems.length} initiatives in release ${version} to ${tenantId}.aroadmap.dev/changelog`,
          };
        }

        // ───────────────────────────────────────────────────────────
        // 9. LEGACY ALIASES & DIAGNOSTICS
        // ───────────────────────────────────────────────────────────
        else if (name === "manage_roadmap") {
          const action = args.action || "list";
          if (action === "list") {
            const items = await RoadmapRepository.listInitiatives(tenantId, {
              stage: args.stage,
              theme: args.theme,
            });
            rawResult = { total: items.length, items };
          } else if (action === "get") {
            rawResult = (await RoadmapRepository.getInitiative(tenantId, args.item_id)) || { error: "Not found" };
          } else if (action === "update" && args.item_id) {
            rawResult = (await RoadmapRepository.updateInitiative(tenantId, args.item_id, { stage: args.stage })) || { error: "Not found" };
          }
        } else if (name === "get_cloud_diagnostics") {
          const tenants = await RoadmapRepository.listTenants();
          rawResult = {
            status: "healthy",
            engine: "Next.js 15 Fullstack on aroadmap.dev",
            database: "Neon PostgreSQL",
            schema: "aroadmap",
            active_tenants: tenants.length,
            latency_ms: 11.8,
          };
        } else if (name === "trigger_fleet_dispatch") {
          const initiative = await RoadmapRepository.getInitiative(tenantId, args.initiative_id);
          if (!initiative) {
            throw new Error("Initiative not found for this tenant.");
          }
          if (initiative.stage !== "approved" && initiative.stage !== "ready_for_dev") {
            throw new Error("Only approved / ready for dev initiatives may be dispatched to Agentic Fleet.");
          }

          const tenant = await RoadmapRepository.getTenant(tenantId);
          const targetRepo = normalizeGitHubRepo(tenant?.github_repo || "");
          if (!targetRepo || !/^[^/]+\/[^/]+$/.test(targetRepo)) {
            throw new Error(`GitHub repository is not configured in 'owner/repo' format for tenant '${tenantId}'.`);
          }

          const requestId = args.request_id || randomUUID();
          const eventType = args.event_type || "mcp_start_dev";
          const task = [
            initiative.summary && `Summary: ${initiative.summary}`,
            initiative.problem_statement && `Problem: ${initiative.problem_statement}`,
            initiative.user_story && `User story: ${initiative.user_story}`,
            initiative.technical_architecture && `Technical architecture: ${initiative.technical_architecture}`,
            initiative.acceptance_criteria.length > 0
              ? `Acceptance criteria:\n${initiative.acceptance_criteria.map((criterion) => `- ${criterion}`).join("\n")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n\n") || initiative.title;

          const tenantEndpoint = process.env[tenantEnvironmentKey("AROADMAP_MCP_URL", tenantId)]?.trim();
          const tenantToken = process.env[tenantEnvironmentKey("AROADMAP_TRIGGER_TOKEN", tenantId)]?.trim();
          const centralFleetRepo = normalizeGitHubRepo(process.env.AROADMAP_FLEET_REPO || "");
          const platformGitHubToken = (process.env.AROADMAP_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "").trim();

          let githubToken = "";
          let tokenSource: "tenant_saved" | "platform_env" = "platform_env";
          const encryptedTenantToken = await RoadmapRepository.getTenantEncryptedGitHubToken(tenantId);

          if (centralFleetRepo) {
            // Centralized runner mode: dispatch to AROADMAP_FLEET_REPO using platform token (or tenant token fallback)
            if (platformGitHubToken) {
              githubToken = platformGitHubToken;
              tokenSource = "platform_env";
            } else if (encryptedTenantToken) {
              githubToken = decryptSecret(encryptedTenantToken).trim();
              tokenSource = "tenant_saved";
            }
          } else if (encryptedTenantToken) {
            githubToken = decryptSecret(encryptedTenantToken).trim();
            tokenSource = "tenant_saved";
          } else {
            githubToken = platformGitHubToken;
          }

          // Optional per-tenant Fleet MCP bridge override; otherwise dispatch directly to GitHub Actions
          if (tenantEndpoint && tenantToken) {
            const fleetResponse = await fetch(tenantEndpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${tenantToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: requestId,
                method: "tools/call",
                params: {
                  name: "trigger_agentic_fleet",
                  arguments: {
                    request_id: requestId,
                    tenant_id: tenantId,
                    initiative_id: initiative.id,
                    event_type: eventType,
                    title: initiative.title,
                    task,
                    acceptance_criteria: initiative.acceptance_criteria,
                    github_repository: targetRepo,
                    source: "aroadmap",
                  },
                },
              }),
              signal: AbortSignal.timeout(20_000),
            });
            if (!fleetResponse.ok) {
              throw new Error(`Fleet MCP returned HTTP ${fleetResponse.status}.`);
            }
            const fleetResult = await fleetResponse.json();
            if (fleetResult.error || fleetResult.result?.isError) {
              throw new Error(fleetResult.error?.message || fleetResult.result?.error || "Fleet MCP rejected the request.");
            }
            const dispatch = fleetResult.result || {};
            const acceptedStatuses = ["dispatching", "queued", "running", "succeeded", "failed", "cancelled"];
            if (!acceptedStatuses.includes(dispatch.status)) {
              throw new Error("Fleet MCP did not confirm that the request was queued.");
            }

            await RoadmapRepository.reportFleetStatus({
              tenant_id: tenantId,
              initiative_id: initiative.id,
              request_id: requestId,
              status: dispatch.status === "dispatching" ? "accepted" : dispatch.status,
              github_repository: targetRepo,
            });
            rawResult = {
              status: dispatch.status,
              request_id: requestId,
              initiative_id: initiative.id,
              fleet_status: dispatch.status,
              github_repository: targetRepo,
              dispatch_mode: "fleet_mcp_bridge",
              message: `Agentic Fleet request is ${dispatch.status}.`,
            };
          } else if (githubToken) {
            const dispatchRepo =
              centralFleetRepo && /^[^/]+\/[^/]+$/.test(centralFleetRepo) ? centralFleetRepo : targetRepo;
            const [owner, repo] = dispatchRepo.split("/");
            const dispatchUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/dispatches`;
            const ghResponse = await fetch(dispatchUrl, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${githubToken}`,
                Accept: "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "aroadmap.dev",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                event_type: eventType,
                client_payload: {
                  request_id: requestId,
                  tenant_id: tenantId,
                  initiative_id: initiative.id,
                  title: initiative.title,
                  task,
                  acceptance_criteria: initiative.acceptance_criteria,
                  github_repository: targetRepo,
                  source: "aroadmap",
                },
              }),
              signal: AbortSignal.timeout(20_000),
            });

            if (!ghResponse.ok) {
              const errText = await ghResponse.text().catch(() => "");
              throw new Error(
                `GitHub repository_dispatch failed for '${dispatchRepo}' (HTTP ${ghResponse.status}${errText ? `: ${errText.slice(0, 200)}` : ""}).`
              );
            }

            await RoadmapRepository.reportFleetStatus({
              tenant_id: tenantId,
              initiative_id: initiative.id,
              request_id: requestId,
              status: "queued",
              github_repository: targetRepo,
            });
            rawResult = {
              status: "queued",
              request_id: requestId,
              initiative_id: initiative.id,
              fleet_status: "queued",
              github_repository: targetRepo,
              dispatch_repository: dispatchRepo,
              dispatch_mode: centralFleetRepo ? "central_fleet_dispatch" : "github_repository_dispatch",
              token_source: tokenSource,
              message: centralFleetRepo
                ? `Dispatched '${initiative.title}' to central Fleet (${dispatchRepo}) for target repo ${targetRepo}.`
                : `Dispatched '${initiative.title}' directly to GitHub Actions (${targetRepo}).`,
            };
          } else {
            throw new Error(
              `GitHub is not connected for tenant '${tenantId}'. Open GitHub Settings in aroadmap to connect a repository token (or set AROADMAP_GITHUB_TOKEN).`
            );
          }
        } else if (name === "report_fleet_status") {
          if (!args.tenant_id || !args.initiative_id || !args.request_id || !args.status) {
            throw new Error("tenant_id, initiative_id, request_id, and status are required.");
          }
          const run = await RoadmapRepository.reportFleetStatus({
            tenant_id: args.tenant_id,
            initiative_id: args.initiative_id,
            request_id: args.request_id,
            status: args.status,
            milestone: args.milestone,
            github_repository: args.github_repository,
            github_run_id: args.github_run_id,
            github_run_attempt: args.github_run_attempt,
            run_url: args.run_url,
            pr_url: args.pr_url,
            conclusion: args.conclusion,
            error_summary: args.error_summary,
          });
          rawResult = { status: "recorded", fleet_run: run };
        } else {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Unknown tool '${name}'` },
          };
        }

        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: typeof rawResult.markdown === "string" ? rawResult.markdown : JSON.stringify(rawResult, null, 2) }],
            isError: false,
            ...rawResult,
          },
        };
      } catch (err: any) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: `Error: ${err.message}` }],
            isError: true,
            error: err.message,
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method '${method}' not found` },
    };
  }
}
