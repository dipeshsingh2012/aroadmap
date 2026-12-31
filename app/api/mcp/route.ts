import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { MCPServerHandler } from "@/lib/mcp-server";
import { tenantEnvironmentKey } from "@/lib/tenant-env";

function matchesBearerToken(header: string | null, expected: string | undefined): boolean {
  const provided = header?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const expectedTrimmed = expected?.trim();
  if (!provided || !expectedTrimmed) return false;
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expectedTrimmed);
  return providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes);
}

function isOwnerMcpKey(authHeader: string | null): boolean {
  return matchesBearerToken(authHeader, process.env.AROADMAP_MCP_API_KEY);
}

function isAuthorizedForReporting(tenantId: string, authHeader: string | null): boolean {
  if (!authHeader) return false;
  if (isOwnerMcpKey(authHeader)) return true;
  if (matchesBearerToken(authHeader, process.env.AROADMAP_REPORT_TOKEN)) return true;
  if (tenantId) {
    const tenantKey = tenantEnvironmentKey("AROADMAP_TOKEN", tenantId);
    if (matchesBearerToken(authHeader, process.env[tenantKey])) return true;
  }
  return false;
}

function isAuthorizedForDispatch(tenantId: string, authHeader: string | null): boolean {
  if (!authHeader) return false;
  if (isOwnerMcpKey(authHeader)) return true;
  if (tenantId) {
    const tenantKey = tenantEnvironmentKey("AROADMAP_TRIGGER_TOKEN", tenantId);
    if (matchesBearerToken(authHeader, process.env[tenantKey])) return true;
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const authHeader = req.headers.get("authorization");
    const toolName = body?.method === "tools/call" ? body?.params?.name : undefined;
    const toolArguments = body?.params?.arguments;
    const tenantId = String(toolArguments?.tenant_id || "").toLowerCase().trim();

    let authorized = false;
    if (toolName === "report_fleet_status") {
      authorized = isAuthorizedForReporting(tenantId, authHeader);
    } else if (
      toolName === "trigger_fleet_dispatch" ||
      (toolName === "transition_initiative_stage" && toolArguments?.stage === "development")
    ) {
      authorized = isAuthorizedForDispatch(tenantId, authHeader);
    } else {
      authorized = isOwnerMcpKey(authHeader);
    }

    if (!authorized) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id: body?.id ?? null,
          error: { code: -32001, message: "Unauthorized MCP request." },
        },
        { status: 401 }
      );
    }

    const response = await MCPServerHandler.handleRequest(body);
    if (!response) {
      return new NextResponse(null, { status: 204 });
    }
    return NextResponse.json(response);
  } catch (err: any) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: err.message } },
      { status: 400 }
    );
  }
}
