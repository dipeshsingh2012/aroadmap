import { NextRequest, NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth";
import { RoadmapRepository } from "@/lib/db";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string; id: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;
  const { tenant, id } = await params;
  const delta = Number(req.nextUrl.searchParams.get("delta") || 1);
  const updated = await RoadmapRepository.upvoteInitiative(tenant, id, delta);
  if (!updated) {
    return NextResponse.json({ error: "Initiative not found" }, { status: 404 });
  }
  return NextResponse.json(updated);
}
