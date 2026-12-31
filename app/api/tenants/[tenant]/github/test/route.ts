import { NextRequest, NextResponse } from "next/server";
import { requireApiSession } from "@/lib/auth";
import { decryptSecret, normalizeGitHubRepo } from "@/lib/crypto";
import { RoadmapRepository } from "@/lib/db";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ tenant: string }> }
) {
  const auth = await requireApiSession(req);
  if (auth.response) return auth.response;

  const { tenant: tenantId } = await params;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      github_repo?: string;
      github_token?: string;
    };

    const tenant = await RoadmapRepository.getTenant(tenantId);
    const repo = normalizeGitHubRepo(body.github_repo ?? tenant?.github_repo ?? "");
    if (!repo || !/^[^/]+\/[^/]+$/.test(repo)) {
      return NextResponse.json(
        { ok: false, error: "Enter a valid GitHub repository in 'owner/repo' format." },
        { status: 400 }
      );
    }

    let token = (body.github_token || "").trim();
    let tokenSource: "provided" | "tenant_saved" | "platform_env" = "provided";

    if (!token) {
      const encrypted = await RoadmapRepository.getTenantEncryptedGitHubToken(tenantId);
      if (encrypted) {
        token = decryptSecret(encrypted);
        tokenSource = "tenant_saved";
      } else {
        token = (process.env.AROADMAP_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "").trim();
        tokenSource = "platform_env";
      }
    }

    if (!token) {
      return NextResponse.json(
        { ok: false, error: "No GitHub token provided or saved for this tenant." },
        { status: 400 }
      );
    }

    const [owner, repoName] = repo.split("/");
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "aroadmap.dev",
    };

    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`,
      { headers, signal: AbortSignal.timeout(15_000) }
    );

    if (!repoRes.ok) {
      const detail =
        repoRes.status === 401
          ? "Token was rejected by GitHub (401 Unauthorized)."
          : repoRes.status === 404
          ? `Repository '${repo}' was not found or the token does not have access to it (404).`
          : `GitHub returned HTTP ${repoRes.status}.`;
      return NextResponse.json({ ok: false, error: detail }, { status: 422 });
    }

    const repoData = (await repoRes.json()) as {
      full_name?: string;
      private?: boolean;
      permissions?: { push?: boolean; admin?: boolean };
    };

    // Check if .github/workflows/agentic-sdlc.yml exists
    let workflowFound = false;
    try {
      const wfRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/.github/workflows/agentic-sdlc.yml`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );
      workflowFound = wfRes.ok;
    } catch {
      workflowFound = false;
    }

    return NextResponse.json({
      ok: true,
      repo: repoData.full_name || repo,
      private: Boolean(repoData.private),
      can_push: Boolean(repoData.permissions?.push || repoData.permissions?.admin),
      workflow_found: workflowFound,
      token_source: tokenSource,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Connection test failed." },
      { status: 500 }
    );
  }
}
