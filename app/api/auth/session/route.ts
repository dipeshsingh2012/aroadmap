import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, isAuthConfigured } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({
      configured: isAuthConfigured(),
      authenticated: false,
      user: null,
    });
  }

  return NextResponse.json({
    configured: isAuthConfigured(),
    authenticated: true,
    user: {
      email: session.email,
      name: session.name || session.email,
      picture: session.picture || null,
    },
  });
}
