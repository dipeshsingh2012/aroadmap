import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { PATCH } from "../app/api/tenants/[tenant]/initiatives/[id]/route";
import { createSessionToken, SESSION_COOKIE_NAME } from "../lib/auth";
import { encryptSecret } from "../lib/crypto";
import { RoadmapRepository } from "../lib/db";
import { RoadmapInitiative, Tenant } from "../lib/types";

const tenantId = "acme";
const initiative: RoadmapInitiative = {
  id: "init-fleet-test",
  tenant_id: tenantId,
  title: "Fleet start test",
  stage: "backlog",
  theme: "Core AI & Retrieval",
  priority: "P1 - High",
  target_persona: "AI Engineer",
  quarter: "In Backlog",
  summary: "Test direct GitHub repository_dispatch from Ready for dev.",
  problem_statement: "",
  user_story: "",
  success_metrics: [],
  acceptance_criteria: ["Dispatch a GitHub repository_dispatch event."],
  technical_architecture: "",
  rice: { reach: 50, impact: 3, confidence: 80, effort: 3, score: 40 },
  upvotes: 0,
  tags: [],
};

async function runTest() {
  const originalFetch = globalThis.fetch;
  const originalGetInitiative = RoadmapRepository.getInitiative;
  const originalUpdateInitiative = RoadmapRepository.updateInitiative;
  const originalGetTenant = RoadmapRepository.getTenant;
  const originalGetTenantToken = RoadmapRepository.getTenantEncryptedGitHubToken;
  const originalReportFleetStatus = RoadmapRepository.reportFleetStatus;
  const envKeys = [
    "AUTH_SESSION_SECRET",
    "ALLOWED_OWNER_EMAILS",
    "AROADMAP_FLEET_REPO",
    "AROADMAP_GITHUB_TOKEN",
    "AROADMAP_MCP_URL_ACME",
    "AROADMAP_TRIGGER_TOKEN_ACME",
  ];
  const previousEnvironment = envKeys.map((key) => process.env[key]);
  const fetchUrls: string[] = [];
  const fetchPayloads: Record<string, unknown>[] = [];
  const fetchAuthorizationHeaders: string[] = [];
  let githubStatus = 204;

  process.env.AUTH_SESSION_SECRET = "test-auth-session-secret-with-at-least-32-bytes";
  process.env.ALLOWED_OWNER_EMAILS = "owner@example.com";
  delete process.env.AROADMAP_FLEET_REPO;
  delete process.env.AROADMAP_GITHUB_TOKEN;
  delete process.env.AROADMAP_MCP_URL_ACME;
  delete process.env.AROADMAP_TRIGGER_TOKEN_ACME;

  const encryptedToken = encryptSecret("ghp_tenant_specific_secret_token");

  RoadmapRepository.getInitiative = async () => ({ ...initiative });
  RoadmapRepository.updateInitiative = async (_tenantId, _id, updates) => {
    Object.assign(initiative, updates);
    return initiative;
  };
  RoadmapRepository.getTenant = async (): Promise<Tenant> => ({
    id: tenantId,
    name: "Acme",
    subdomain: tenantId,
    github_repo: "acme/product",
    github_connected: true,
  });
  RoadmapRepository.getTenantEncryptedGitHubToken = async () => encryptedToken;
  RoadmapRepository.reportFleetStatus = async () => ({ status: "queued" });
  globalThis.fetch = async (input, init) => {
    fetchUrls.push(String(input));
    fetchPayloads.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    fetchAuthorizationHeaders.push(new Headers(init?.headers).get("authorization") || "");
    return new Response(githubStatus === 204 ? null : "Forbidden", {
      status: githubStatus,
    });
  };

  try {
    const sessionToken = await createSessionToken({ email: "owner@example.com", name: "Owner" });
    const params = { params: Promise.resolve({ tenant: tenantId, id: initiative.id }) };
    const makeRequest = (authenticated = true) =>
      new NextRequest(`https://aroadmap.test/api/tenants/${tenantId}/initiatives/${initiative.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(authenticated ? { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          stage: "ready_for_dev",
          quarter: "In Backlog",
          request_id: "fleet-start-test-request",
        }),
      });

    // 1. Unauthenticated request rejected with 401
    const unauth = await PATCH(makeRequest(false), params);
    assert.equal(unauth.status, 401);

    // 2. Authenticated request dispatches directly to GitHub repository_dispatch
    initiative.stage = "backlog";
    const success = await PATCH(makeRequest(true), params);
    const successBody = await success.json();
    assert.equal(success.status, 200);
    assert.equal(successBody.stage, "ready_for_dev");
    assert.equal(successBody.request_id, "fleet-start-test-request");
    assert.equal(successBody.dispatch_mode, "github_repository_dispatch");
    assert.equal(initiative.stage, "ready_for_dev");
    assert.equal(fetchUrls[0], "https://api.github.com/repos/acme/product/dispatches");
    assert.equal(fetchAuthorizationHeaders[0], "Bearer ghp_tenant_specific_secret_token");
    assert.equal(successBody.token_source, "tenant_saved");
    assert.equal(fetchPayloads[0].event_type, "mcp_start_dev");
    const clientPayload = fetchPayloads[0].client_payload as {
      tenant_id: string;
      initiative_id: string;
      github_repository: string;
    };
    assert.equal(clientPayload.tenant_id, tenantId);
    assert.equal(clientPayload.initiative_id, initiative.id);
    assert.equal(clientPayload.github_repository, "acme/product");

    // 3. Centralized Fleet Repo dispatch mode (tenant repo needs 0 workflows)
    process.env.AROADMAP_FLEET_REPO = "dipeshsingh2012/agentic-fleet";
    process.env.AROADMAP_GITHUB_TOKEN = "ghp_central_fleet_token";
    initiative.stage = "backlog";
    const centralRes = await PATCH(makeRequest(true), params);
    const centralBody = await centralRes.json();
    assert.equal(centralRes.status, 200);
    assert.equal(centralBody.dispatch_mode, "central_fleet_dispatch");
    assert.equal(centralBody.dispatch_repository, "dipeshsingh2012/agentic-fleet");
    assert.equal(fetchUrls[1], "https://api.github.com/repos/dipeshsingh2012/agentic-fleet/dispatches");
    assert.equal(fetchAuthorizationHeaders[1], "Bearer ghp_central_fleet_token");
    assert.equal((fetchPayloads[1].client_payload as { github_repository: string }).github_repository, "acme/product");

    // 4. GitHub API error rolls back initiative stage and returns 409
    delete process.env.AROADMAP_FLEET_REPO;
    initiative.stage = "backlog";
    githubStatus = 403;
    const failed = await PATCH(makeRequest(true), params);
    const failedBody = await failed.json();
    assert.equal(failed.status, 409);
    assert.match(failedBody.error, /GitHub repository_dispatch failed/);
    assert.equal(initiative.stage, "backlog");

    console.log("Direct GitHub repository_dispatch fleet start tests passed.");
  } finally {
    globalThis.fetch = originalFetch;
    RoadmapRepository.getInitiative = originalGetInitiative;
    RoadmapRepository.updateInitiative = originalUpdateInitiative;
    RoadmapRepository.getTenant = originalGetTenant;
    RoadmapRepository.getTenantEncryptedGitHubToken = originalGetTenantToken;
    RoadmapRepository.reportFleetStatus = originalReportFleetStatus;
    envKeys.forEach((key, index) => {
      if (previousEnvironment[index] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previousEnvironment[index];
      }
    });
  }
}

runTest().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
