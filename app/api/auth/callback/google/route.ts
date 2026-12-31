import { NextRequest, NextResponse } from "next/server";
import {
  createHandoffToken,
  createSessionToken,
  getRootOrigin,
  getSessionCookieDomain,
  isAllowedOwnerEmail,
  isAuthConfigured,
  isSecureRequest,
  OAUTH_STATE_COOKIE_NAME,
  sanitizeRedirectTarget,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifyOAuthStateToken,
} from "@/lib/auth";

export async function GET(req: NextRequest) {
  const rootOrigin = getRootOrigin(req);

  if (!isAuthConfigured()) {
    return NextResponse.redirect(`${rootOrigin}/login?error=not_configured`);
  }

  const oauthError = req.nextUrl.searchParams.get("error");
  if (oauthError) {
    return NextResponse.redirect(`${rootOrigin}/login?error=${encodeURIComponent(oauthError)}`);
  }

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const stateCookie = req.cookies.get(OAUTH_STATE_COOKIE_NAME)?.value;

  const verifiedState = await verifyOAuthStateToken(state, stateCookie);
  if (!code || !verifiedState) {
    return NextResponse.redirect(`${rootOrigin}/login?error=invalid_state`);
  }

  const redirectUri = `${rootOrigin}/api/auth/callback/google`;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
        client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      console.error("Google token exchange failed:", await tokenRes.text());
      return NextResponse.redirect(`${rootOrigin}/login?error=token_exchange_failed`);
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(`${rootOrigin}/login?error=missing_access_token`);
    }

    const userInfoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userInfoRes.ok) {
      console.error("Google userinfo fetch failed:", await userInfoRes.text());
      return NextResponse.redirect(`${rootOrigin}/login?error=userinfo_failed`);
    }

    const userInfo = (await userInfoRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!userInfo.email || userInfo.email_verified !== true || !isAllowedOwnerEmail(userInfo.email)) {
      return NextResponse.redirect(`${rootOrigin}/login?error=unauthorized`);
    }

    const sessionToken = await createSessionToken({
      email: userInfo.email,
      name: userInfo.name,
      picture: userInfo.picture,
    });

    const destination = sanitizeRedirectTarget(verifiedState.next, req);
    const currentHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();
    const cookieDomain = getSessionCookieDomain(currentHost);
    const secure = isSecureRequest(req);

    const destUrl = new URL(destination);
    let redirectTarget = destination;
    if (destUrl.host.toLowerCase() !== currentHost && !cookieDomain) {
      const handoffToken = await createHandoffToken(
        { email: userInfo.email, name: userInfo.name, picture: userInfo.picture },
        `${destUrl.pathname}${destUrl.search}`
      );
      const handoffUrl = new URL("/api/auth/handoff", destUrl.origin);
      handoffUrl.searchParams.set("token", handoffToken);
      redirectTarget = handoffUrl.toString();
    }

    const response = NextResponse.redirect(redirectTarget);
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    });
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    });

    return response;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return NextResponse.redirect(`${rootOrigin}/login?error=callback_error`);
  }
}
