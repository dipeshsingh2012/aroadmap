"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Lock, AlertCircle } from "lucide-react";

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "This Google account is not authorized to access aroadmap.dev.",
  not_configured:
    "Google SSO is not configured yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, AUTH_SESSION_SECRET, and ALLOWED_OWNER_EMAILS.",
  invalid_state: "Sign-in session expired or state mismatch. Please try again.",
  token_exchange_failed: "Could not complete sign-in with Google. Please try again.",
  userinfo_failed: "Could not retrieve Google account profile. Please try again.",
  callback_error: "An unexpected error occurred during Google sign-in.",
  access_denied: "Google sign-in was cancelled.",
};

function LoginContent() {
  const searchParams = useSearchParams();
  const next = searchParams.get("next") || "/";
  const errorCode = searchParams.get("error");
  const errorMessage = errorCode ? ERROR_MESSAGES[errorCode] || `Sign-in failed (${errorCode}).` : null;
  const [isRedirectingToRoot, setIsRedirectingToRoot] = useState(false);

  // In local dev, Next.js relativizes middleware redirects to localhost, so bounce *.localhost
  // to the root localhost origin where the primary session cookie and OAuth callback live.
  useEffect(() => {
    if (typeof window === "undefined" || errorCode) return;
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith(".localhost")) {
      setIsRedirectingToRoot(true);
      const port = window.location.port ? `:${window.location.port}` : "";
      const rootLoginUrl = `${window.location.protocol}//localhost${port}/login?next=${encodeURIComponent(next)}`;
      window.location.replace(rootLoginUrl);
    }
  }, [next, errorCode]);

  if (isRedirectingToRoot) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-400">
        Checking session...
      </div>
    );
  }

  const googleSignInHref = `/api/auth/google?next=${encodeURIComponent(next)}`;

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center mx-auto shadow-sm">
            <Lock size={22} />
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">aroadmap.dev</h1>
          <p className="text-xs text-slate-500">
            Private Product Strategy &amp; Autonomous SDLC Hub
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs"
          >
            <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        <a
          href={googleSignInHref}
          className="w-full inline-flex items-center justify-center gap-3 px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold shadow-2xs transition-colors"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.14-4.06 1.14-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.29 14.28A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.28V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l4-3.1z"
            />
            <path
              fill="#EA4335"
              d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l4 3.1C6.23 6.88 8.88 4.77 12 4.77z"
            />
          </svg>
          <span>Sign in with Google</span>
        </a>

        <p className="text-[11px] text-center text-slate-400">
          Access is restricted to authorized workspace owners.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50 text-xs text-slate-400">
          Loading sign-in...
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
