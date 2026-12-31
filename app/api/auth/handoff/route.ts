import { NextRequest, NextResponse } from "next/server";
import {
  createSessionToken,
  getRootOrigin,
  getSessionCookieDomain,
  isSecureRequest,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifyHandoffToken,
} from "@/lib/auth";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const handoff = await verifyHandoffToken(token);

  if (!handoff) {
    const rootOrigin = getRootOrigin(req);
    return NextResponse.redirect(`${rootOrigin}/login?error=invalid_state`);
  }

  const sessionToken = await createSessionToken({
    email: handoff.email,
    name: handoff.name,
    picture: handoff.picture,
  });

  const currentHost = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "http";
  const cookieDomain = getSessionCookieDomain(currentHost);
  const safePath = handoff.next.startsWith("/") && !handoff.next.startsWith("//") ? handoff.next : "/";
  const response = NextResponse.redirect(`${proto}://${currentHost}${safePath}`);
  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    ...(cookieDomain ? { domain: cookieDomain } : {}),
  });

  return response;
}
