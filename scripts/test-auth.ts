import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as mcpPost } from "../app/api/mcp/route";
import {
  createHandoffToken,
  createOAuthStateToken,
  createSessionToken,
  getSessionCookieDomain,
  sanitizeRedirectTarget,
  verifyHandoffToken,
  verifyOAuthStateToken,
  verifySessionToken,
} from "../lib/auth";

async function runTests() {
  const prevEnv = {
    AUTH_SESSION_SECRET: process.env.AUTH_SESSION_SECRET,
    ALLOWED_OWNER_EMAILS: process.env.ALLOWED_OWNER_EMAILS,
    ROOT_DOMAIN: process.env.ROOT_DOMAIN,
    AROADMAP_MCP_API_KEY: process.env.AROADMAP_MCP_API_KEY,
    AROADMAP_REPORT_TOKEN: process.env.AROADMAP_REPORT_TOKEN,
  };

  process.env.AUTH_SESSION_SECRET = "test-session-secret-that-is-longer-than-32-bytes";
  process.env.ALLOWED_OWNER_EMAILS = "owner@gmail.com";
  process.env.ROOT_DOMAIN = "aroadmap.dev";
  process.env.AROADMAP_MCP_API_KEY = "owner-mcp-secret-key";
  process.env.AROADMAP_REPORT_TOKEN = "fleet-report-only-token";

  try {
    // 1. Session token round-trip & allowlist enforcement
    const token = await createSessionToken({ email: "Owner@Gmail.com", name: "Owner" });
    const session = await verifySessionToken(token);
    assert.equal(session?.email, "owner@gmail.com");

    // Tampered signature rejected
    assert.equal(await verifySessionToken(`${token}x`), null);

    // Non-allowlisted user rejected
    const outsiderToken = await createSessionToken({ email: "other@gmail.com" });
    assert.equal(await verifySessionToken(outsiderToken), null);

    // 2. OAuth state token CSRF verification
    const { state, nonce } = await createOAuthStateToken("https://rfpengine.aroadmap.dev/");
    const verified = await verifyOAuthStateToken(state, nonce);
    assert.equal(verified?.next, "https://rfpengine.aroadmap.dev/");
    assert.equal(await verifyOAuthStateToken(state, "wrong-nonce"), null);

    // 3. Open-redirect protection & cookie domain resolution
    const req = new NextRequest("https://aroadmap.dev/api/auth/google");
    assert.equal(
      sanitizeRedirectTarget("https://rfpengine.aroadmap.dev/changelog", req),
      "https://rfpengine.aroadmap.dev/changelog"
    );
    assert.equal(
      sanitizeRedirectTarget("https://evil.example.com/steal", req),
      "https://aroadmap.dev/"
    );
    assert.equal(getSessionCookieDomain("rfpengine.aroadmap.dev"), ".aroadmap.dev");
    assert.equal(getSessionCookieDomain("rfpengine.localhost:3000"), undefined);

    // Handoff token round-trip
    const handoffToken = await createHandoffToken({ email: "owner@gmail.com" }, "/changelog");
    const handoff = await verifyHandoffToken(handoffToken);
    assert.equal(handoff?.email, "owner@gmail.com");
    assert.equal(handoff?.next, "/changelog");
    assert.equal(await verifyHandoffToken(`${handoffToken}x`), null);

    // 4. MCP endpoint auth checks
    const makeMcpReq = (body: Record<string, unknown>, bearer?: string) =>
      new NextRequest("https://aroadmap.dev/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
        body: JSON.stringify(body),
      });

    // Unauthenticated tools/list -> 401
    const unauthList = await mcpPost(makeMcpReq({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    assert.equal(unauthList.status, 401);

    // Report-only token cannot call tools/list or transition_initiative_stage -> 401
    const reportList = await mcpPost(
      makeMcpReq({ jsonrpc: "2.0", id: 2, method: "tools/list" }, "fleet-report-only-token")
    );
    assert.equal(reportList.status, 401);

    const reportBypass = await mcpPost(
      makeMcpReq(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "transition_initiative_stage",
            arguments: { tenant_id: "rfpengine", item_id: "1", stage: "development" },
          },
        },
        "fleet-report-only-token"
      )
    );
    assert.equal(reportBypass.status, 401);

    // Owner MCP API key can call tools/list -> 200
    const ownerList = await mcpPost(
      makeMcpReq({ jsonrpc: "2.0", id: 4, method: "tools/list" }, "owner-mcp-secret-key")
    );
    assert.equal(ownerList.status, 200);
    const ownerListBody = await ownerList.json();
    assert.ok(Array.isArray(ownerListBody?.result?.tools) && ownerListBody.result.tools.length >= 10);

    console.log("All auth & MCP security tests passed.");
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
