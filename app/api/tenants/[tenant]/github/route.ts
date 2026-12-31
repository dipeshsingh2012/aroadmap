import { NextRequest, NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth";
import { encryptSecret, normalizeGitHubRepo } from "@/lib/crypto";
import { RoadmapRepository } from "@/lib/db";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant: tenantId } = await params;
  const tenant = await RoadmapRepository.getTenant(tenantId);
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found." }, { status: 404 });
  }

  return NextResponse.json({
    github_repo: tenant.github_repo || "",
    github_connected: Boolean(tenant.github_connected),
    platform_fallback_configured: Boolean(
      (process.env.AROADMAP_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "").trim()
    ),
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant: tenantId } = await params;
  try {
    const body = (await req.json()) as {
      github_repo?: string;
      github_token?: string;
      clear_token?: boolean;
    };

    const updates: { github_repo?: string; github_token_encrypted?: string | null } = {};

    if (typeof body.github_repo === "string") {
      const normalized = normalizeGitHubRepo(body.github_repo);
      if (normalized && !/^[^/]+\/[^/]+$/.test(normalized)) {
        return NextResponse.json(
          { error: "GitHub repository must be in 'owner/repo' format (e.g. dipeshsingh2012/CLIFF)." },
          { status: 400 }
        );
      }
      updates.github_repo = normalized;
    }

    if (body.clear_token === true) {
      updates.github_token_encrypted = null;
    } else if (typeof body.github_token === "string" && body.github_token.trim().length > 0) {
      updates.github_token_encrypted = encryptSecret(body.github_token.trim());
    }

    const updated = await RoadmapRepository.updateTenantGitHub(tenantId, updates);
    if (!updated) {
      return NextResponse.json({ error: "Tenant not found." }, { status: 404 });
    }

    return NextResponse.json({
      tenant: updated,
      github_repo: updated.github_repo || "",
      github_connected: Boolean(updated.github_connected),
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to update GitHub settings." },
      { status: 400 }
    );
  }
}
