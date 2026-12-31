import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieDomain, isSecureRequest, SESSION_COOKIE_NAME } from "@/lib/auth";

export async function POST(req: NextRequest) {
  const cookieDomain = getSessionCookieDomain(
    req.headers.get("x-forwarded-host") || req.headers.get("host")
  );
  const secure = isSecureRequest(req);
  const response = NextResponse.json({ authenticated: false });

  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    ...(cookieDomain ? { domain: cookieDomain } : {}),
  });

  return response;
}
