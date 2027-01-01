import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth";
import { RoadmapRepository } from "@/lib/db";
import { MCPServerHandler } from "@/lib/mcp-server";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant, id } = await params;
  const item = await RoadmapRepository.getInitiative(tenant, id);
  if (!item) {
    return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
  }
  return NextResponse.json(item);
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant, id } = await params;
  try {
    const body = await req.json();
    const existing = await RoadmapRepository.getInitiative(tenant, id);
    if (!existing) {
      return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
    }

    const isFleetStage = body?.stage === "ready_for_dev" || body?.stage === "development";
    const stageChanged = isFleetStage && body.stage !== existing.stage;
    const explicitDispatch = body?.dispatch_fleet === true;
    const shouldDispatch = isFleetStage && (stageChanged || explicitDispatch);

    if (shouldDispatch && body.stage === "ready_for_dev") {
      const updated = await RoadmapRepository.updateInitiative(tenant, id, body);
      if (!updated) {
        return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
      }

      const dispatch = await MCPServerHandler.handleRequest({
        jsonrpc: "2.0",
        id: randomUUID(),
        method: "tools/call",
        params: {
          name: "trigger_fleet_dispatch",
          arguments: {
            tenant_id: tenant,
            initiative_id: id,
            event_type: "mcp_start_dev",
            request_id: typeof body.request_id === "string" ? body.request_id : undefined,
          },
        },
      });
      const result = dispatch?.result;
      if (!result || result.isError || result.error) {
        await RoadmapRepository.updateInitiative(tenant, id, {
          stage: existing.stage,
          quarter: existing.quarter,
        });
        return NextResponse.json(
          { error: result?.error || "Could not dispatch Agentic Fleet." },
          { status: 409 }
        );
      }
      return NextResponse.json({ ...updated, ...result, initiative_id: id, stage: "ready_for_dev" });
    }

    if (shouldDispatch && body.stage === "development") {
      const { stage: _stage, dispatch_fleet: _dispatch, request_id: _reqId, ...otherFields } = body;
      if (Object.keys(otherFields).length > 0) {
        await RoadmapRepository.updateInitiative(tenant, id, otherFields);
      }
      const transition = await MCPServerHandler.handleRequest({
        jsonrpc: "2.0",
        id: randomUUID(),
        method: "tools/call",
        params: {
          name: "transition_initiative_stage",
          arguments: {
            tenant_id: tenant,
            item_id: id,
            stage: "development",
            request_id: typeof body.request_id === "string" ? body.request_id : undefined,
          },
        },
      });
      const result = transition?.result;
      if (!result || result.isError || result.error) {
        return NextResponse.json(
          { error: result?.error || "Could not transition the initiative or dispatch Agentic Fleet." },
          { status: 409 }
        );
      }
      const refreshed = await RoadmapRepository.getInitiative(tenant, id);
      return NextResponse.json({
        ...(refreshed || {}),
        ...result,
        initiative_id: id,
        stage: result.stage || "development",
      });
    }

    const updated = await RoadmapRepository.updateInitiative(tenant, id, body);
    if (!updated) {
      return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
    }
    return NextResponse.json(updated);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant, id } = await params;
  try {
    const success = await RoadmapRepository.deleteInitiative(tenant, id);
    if (!success) {
      return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: "Initiative deleted successfully" });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
