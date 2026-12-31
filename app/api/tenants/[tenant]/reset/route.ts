import { NextRequest, NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth";
import { RoadmapRepository } from "@/lib/db";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;
  const { tenant } = await params;
  const items = await RoadmapRepository.listInitiatives(tenant);
  return NextResponse.json({ message: "Tenant initiatives reloaded", total: items.length });
}
