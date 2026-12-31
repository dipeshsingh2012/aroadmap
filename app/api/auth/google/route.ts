import { NextRequest, NextResponse } from "next/server";
import {
  createOAuthStateToken,
  getRootOrigin,
  getSessionCookieDomain,
  isAuthConfigured,
  isSecureRequest,
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_TTL_SECONDS,
  sanitizeRedirectTarget,
} from "@/lib/auth";

export async function GET(req: NextRequest) {
  const rootOrigin = getRootOrigin(req);

  if (!isAuthConfigured()) {
    return NextResponse.redirect(`${rootOrigin}/login?error=not_configured`);
  }

  const nextUrl = sanitizeRedirectTarget(req.nextUrl.searchParams.get("next"), req);
  const { state, nonce } = await createOAuthStateToken(nextUrl);
  const redirectUri = `${rootOrigin}/api/auth/callback/google`;

  const googleAuthUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  googleAuthUrl.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!.trim());
  googleAuthUrl.searchParams.set("redirect_uri", redirectUri);
  googleAuthUrl.searchParams.set("response_type", "code");
  googleAuthUrl.searchParams.set("scope", "openid email profile");
  googleAuthUrl.searchParams.set("state", state);
  googleAuthUrl.searchParams.set("prompt", "select_account");

  const cookieDomain = getSessionCookieDomain(
    req.headers.get("x-forwarded-host") || req.headers.get("host")
  );
  const response = NextResponse.redirect(googleAuthUrl.toString());
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, nonce, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: "/",
    maxAge: OAUTH_STATE_TTL_SECONDS,
    ...(cookieDomain ? { domain: cookieDomain } : {}),
  });

  return response;
}
