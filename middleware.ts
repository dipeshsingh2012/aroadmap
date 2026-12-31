import { NextRequest, NextResponse } from "next/server";
import {
  createHandoffToken,
  getRootOrigin,
  getSessionCookieDomain,
  getSessionFromRequest,
  sanitizeRedirectTarget,
} from "@/lib/auth";

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - api routes (protected individually by session or MCP bearer auth)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt
     * - public asset files (.svg, .png, .jpg, .jpeg, .gif, .webp)
     */
    "/((?!api/|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

export async function middleware(req: NextRequest) {
  const url = req.nextUrl;
  const hostname = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";

  // Allow /login without authentication; if already signed in, auto-redirect (with handoff for *.localhost)
  if (url.pathname === "/login") {
    const existingSession = await getSessionFromRequest(req);
    if (existingSession && !url.searchParams.get("error")) {
      const target = sanitizeRedirectTarget(url.searchParams.get("next"), req);
      const targetUrl = new URL(target);
      const currentHost = hostname.toLowerCase();
      const cookieDomain = getSessionCookieDomain(hostname);

      if (targetUrl.host.toLowerCase() !== currentHost && !cookieDomain) {
        const handoffToken = await createHandoffToken(
          existingSession,
          `${targetUrl.pathname}${targetUrl.search}`
        );
        const handoffUrl = new URL("/api/auth/handoff", targetUrl.origin);
        handoffUrl.searchParams.set("token", handoffToken);
        return new Response(null, {
          status: 307,
          headers: { Location: handoffUrl.toString() },
        });
      }

      return new Response(null, {
        status: 307,
        headers: { Location: target },
      });
    }
    return NextResponse.next();
  }

  // Enforce private Google SSO session on all pages
  const session = await getSessionFromRequest(req);
  if (!session) {
    const rootOrigin = getRootOrigin(req);
    const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "") || "http";
    const currentUrl = hostname ? `${proto}://${hostname}${url.pathname}${url.search}` : req.url;
    const loginUrl = new URL("/login", rootOrigin);
    loginUrl.searchParams.set("next", currentUrl);
    return new Response(null, {
      status: 307,
      headers: { Location: loginUrl.toString() },
    });
  }

  // Extract host without port
  const host = hostname.replace(/:\d+$/, "").toLowerCase();
  const rootDomain = (process.env.ROOT_DOMAIN || "aroadmap.dev").toLowerCase();

  // Root platform marketing domain: aroadmap.dev, www.aroadmap.dev, or bare localhost
  const isRootPlatform =
    host === rootDomain ||
    host === `www.${rootDomain}` ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "aroadmap.localhost";

  if (isRootPlatform) {
    // If root path '/', rewrite to /home marketing page
    if (url.pathname === "/") {
      return NextResponse.rewrite(new URL("/home", req.url));
    }
    // If '/new' or other platform pages, passthrough directly
    return NextResponse.next();
  }

  // Extract pure tenant subdomain
  let tenantSlug = "";
  if (host.endsWith(`.${rootDomain}`)) {
    tenantSlug = host.replace(`.${rootDomain}`, "").toLowerCase().trim();
  } else if (host.endsWith(".localhost")) {
    tenantSlug = host.replace(".localhost", "").toLowerCase().trim();
  } else {
    // Custom domain support (e.g. roadmap.rfpengine.net)
    tenantSlug = host.split(".")[0];
  }

  if (tenantSlug && tenantSlug !== "www" && tenantSlug !== "app") {
    // Rewrite internally to dynamic [domain] path
    // e.g. https://rfpengine.aroadmap.dev/ -> app/[domain]/page.tsx (domain = 'rfpengine')
    // e.g. https://rfpengine.aroadmap.dev/changelog -> app/[domain]/changelog/page.tsx
    const targetPath = `/${tenantSlug}${url.pathname === "/" ? "" : url.pathname}`;
    return NextResponse.rewrite(new URL(targetPath, req.url));
  }

  // Fallback to home
  return NextResponse.rewrite(new URL("/home", req.url));
}
