"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  ExternalLink,
  Trash2,
} from "lucide-react";
import { Tenant } from "@/lib/types";

interface GitHubSettingsModalProps {
  isOpen: boolean;
  tenant: Tenant;
  onClose: () => void;
  onUpdated: (tenant: Tenant) => void;
}

interface TestResult {
  ok: boolean;
  repo?: string;
  private?: boolean;
  can_push?: boolean;
  workflow_found?: boolean;
  token_source?: string;
  error?: string;
}

export const GitHubSettingsModal: React.FC<GitHubSettingsModalProps> = ({
  isOpen,
  tenant,
  onClose,
  onUpdated,
}) => {
  const [repo, setRepo] = useState(tenant.github_repo || "");
  const [token, setToken] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setRepo(tenant.github_repo || "");
      setToken("");
      setTestResult(null);
      setSaveMessage(null);
      setSaveError(null);
    }
  }, [isOpen, tenant]);

  if (!isOpen) return null;

  const handleTest = async () => {
    setIsTesting(true);
    setTestResult(null);
    setSaveError(null);
    try {
      const res = await fetch(`/api/tenants/${tenant.id}/github/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          github_repo: repo,
          ...(token.trim() ? { github_token: token.trim() } : {}),
        }),
      });
      const data = (await res.json()) as TestResult;
      setTestResult(data);
    } catch (err) {
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : "Connection test failed.",
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const res = await fetch(`/api/tenants/${tenant.id}/github`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          github_repo: repo,
          ...(token.trim() ? { github_token: token.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to save GitHub settings.");
      }
      if (data.tenant) {
        onUpdated(data.tenant);
      }
      setToken("");
      setSaveMessage("GitHub settings saved securely (AES-256-GCM encrypted).");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save GitHub settings.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm("Remove the saved GitHub token for this tenant?")) return;
    setIsDisconnecting(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const res = await fetch(`/api/tenants/${tenant.id}/github`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clear_token: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to disconnect GitHub token.");
      }
      if (data.tenant) {
        onUpdated(data.tenant);
      }
      setTestResult(null);
      setSaveMessage("Saved GitHub token removed.");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to disconnect GitHub token.");
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
              <GitBranch size={16} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">GitHub Integration ({tenant.name})</h2>
              <p className="text-[11px] text-slate-500">
                Connect your repository so Approve &amp; Start Dev dispatches directly to GitHub Actions.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
          {/* Status Banner */}
          <div
            className={`p-3 rounded-xl border flex items-center justify-between ${
              tenant.github_connected
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex items-center gap-2">
              {tenant.github_connected ? (
                <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle size={16} className="text-amber-600 shrink-0" />
              )}
              <div>
                <p className="font-bold">
                  {tenant.github_connected ? "GitHub token connected" : "No tenant GitHub token saved"}
                </p>
                <p className="text-[11px] opacity-80">
                  {tenant.github_connected
                    ? "Token is encrypted at rest (AES-256-GCM) and never shown again."
                    : "Paste a Fine-Grained PAT scoped to this repository below."}
                </p>
              </div>
            </div>
            {tenant.github_connected && (
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={isDisconnecting}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 font-semibold text-[11px] shrink-0"
              >
                <Trash2 size={12} /> {isDisconnecting ? "..." : "Remove"}
              </button>
            )}
          </div>

          {/* Repo Field */}
          <div className="space-y-1">
            <label className="block font-bold text-slate-700">GitHub Repository (`owner/repo`)</label>
            <input
              type="text"
              required
              placeholder="dipeshsingh2012/CLIFF"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Token Field */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-700">
                {tenant.github_connected ? "Replace GitHub Token (optional)" : "GitHub Personal Access Token"}
              </label>
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-blue-600 hover:underline inline-flex items-center gap-1 font-medium"
              >
                Create Fine-Grained PAT <ExternalLink size={10} />
              </a>
            </div>
            <input
              type="password"
              autoComplete="new-password"
              placeholder={tenant.github_connected ? "Leave blank to keep existing token" : "github_pat_..."}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="text-[11px] text-slate-500">
              Scope to this repo with <strong>Contents: Read and write</strong> permission.
            </p>
          </div>

          {/* Test Result */}
          {testResult && (
            <div
              className={`p-3 rounded-xl border space-y-1 ${
                testResult.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold">
                {testResult.ok ? (
                  <CheckCircle2 size={14} className="text-emerald-600" />
                ) : (
                  <AlertCircle size={14} className="text-rose-600" />
                )}
                <span>{testResult.ok ? `Connected to ${testResult.repo}` : testResult.error}</span>
              </div>
              {testResult.ok && (
                <ul className="text-[11px] space-y-0.5 pl-5 list-disc">
                  <li>Visibility: {testResult.private ? "Private" : "Public"}</li>
                  <li>Write access: {testResult.can_push ? "Verified" : "Warning — push permission not reported"}</li>
                  <li>
                    <code>.github/workflows/agentic-sdlc.yml</code>:{" "}
                    {testResult.workflow_found ? "Found" : "Not found yet in default branch"}
                  </li>
                </ul>
              )}
            </div>
          )}

          {saveMessage && (
            <p className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              {saveMessage}
            </p>
          )}
          {saveError && (
            <p role="alert" className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
              {saveError}
            </p>
          )}

          {/* Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={handleTest}
              disabled={isTesting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-50"
            >
              {isTesting ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              <span>{isTesting ? "Testing..." : "Test Connection"}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-xs disabled:opacity-50"
              >
                {isSaving ? <Loader2 size={13} className="animate-spin" /> : null}
                <span>{isSaving ? "Saving..." : "Save Settings"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
