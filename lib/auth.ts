import { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE_NAME = "aroadmap_session";
export const OAUTH_STATE_COOKIE_NAME = "aroadmap_oauth_state";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const OAUTH_STATE_TTL_SECONDS = 10 * 60; // 10 minutes
export const HANDOFF_TTL_SECONDS = 30; // 30 seconds

export interface AuthSession {
  email: string;
  name?: string;
  picture?: string;
  iat: number;
  exp: number;
}

export interface HandoffPayload {
  email: string;
  name?: string;
  picture?: string;
  next: string;
  exp: number;
}

export interface OAuthStatePayload {
  nonce: string;
  next: string;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeJsonBase64Url(value: unknown): string {
  return bytesToBase64Url(encoder.encode(JSON.stringify(value)));
}

function decodeJsonBase64Url<T>(input: string): T | null {
  try {
    const bytes = base64UrlToBytes(input);
    return JSON.parse(decoder.decode(bytes)) as T;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function getSessionSecret(): string {
  return (process.env.AUTH_SESSION_SECRET || "").trim();
}

export function isAuthConfigured(): boolean {
  return (
    Boolean(process.env.GOOGLE_CLIENT_ID?.trim()) &&
    Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim()) &&
    encoder.encode(getSessionSecret()).length >= 32 &&
    getAllowedOwnerEmails().length > 0
  );
}

export function getAllowedOwnerEmails(): string[] {
  return (process.env.ALLOWED_OWNER_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedOwnerEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  const allowed = getAllowedOwnerEmails();
  return allowed.length > 0 && allowed.includes(normalized);
}

export function getRootDomain(): string {
  return (process.env.ROOT_DOMAIN || "aroadmap.dev").toLowerCase().trim();
}

export function getRootOrigin(req: NextRequest): string {
  const configured = process.env.AUTH_ROOT_ORIGIN?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const hostHeader = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "") || "https";
  const [hostname, port] = hostHeader.split(":");
  const lowerHost = hostname.toLowerCase();
  const rootDomain = getRootDomain();

  if (lowerHost === "localhost" || lowerHost.endsWith(".localhost")) {
    return `${proto}://localhost${port ? `:${port}` : ""}`;
  }
  if (lowerHost === "127.0.0.1") {
    return `${proto}://127.0.0.1${port ? `:${port}` : ""}`;
  }
  if (lowerHost === rootDomain || lowerHost.endsWith(`.${rootDomain}`)) {
    return `${proto}://${rootDomain}${port ? `:${port}` : ""}`;
  }
  return `${proto}://${hostHeader}`;
}

export function getSessionCookieDomain(hostHeader: string | null): string | undefined {
  if (!hostHeader) return undefined;
  const host = hostHeader.replace(/:\d+$/, "").toLowerCase().trim();
  const rootDomain = getRootDomain();

  if (host === rootDomain || host.endsWith(`.${rootDomain}`)) {
    return `.${rootDomain}`;
  }
  // Browsers do not share Domain=localhost cookies across *.localhost; keep host-only locally.
  return undefined;
}

export function sanitizeRedirectTarget(rawNext: string | null | undefined, req: NextRequest): string {
  const rootOrigin = getRootOrigin(req);
  if (!rawNext || !rawNext.trim()) {
    return `${rootOrigin}/`;
  }
  const trimmed = rawNext.trim();
  // Allow relative paths
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return `${rootOrigin}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return `${rootOrigin}/`;
    }
    const host = parsed.hostname.toLowerCase();
    const rootDomain = getRootDomain();
    const isAllowedHost =
      host === rootDomain ||
      host.endsWith(`.${rootDomain}`) ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host === "127.0.0.1";
    if (!isAllowedHost) {
      return `${rootOrigin}/`;
    }
    return parsed.toString();
  } catch {
    return `${rootOrigin}/`;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function signPayload(payloadB64: string, secret: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  return bytesToBase64Url(new Uint8Array(sig));
}

async function verifySignedToken<T>(token: string | undefined | null): Promise<T | null> {
  const secret = getSessionSecret();
  if (!token || encoder.encode(secret).length < 32) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSigB64 = await signPayload(payloadB64, secret);
  try {
    const providedBytes = base64UrlToBytes(sigB64);
    const expectedBytes = base64UrlToBytes(expectedSigB64);
    if (!constantTimeEqual(providedBytes, expectedBytes)) return null;
  } catch {
    return null;
  }

  return decodeJsonBase64Url<T>(payloadB64);
}

export async function createSessionToken(user: {
  email: string;
  name?: string;
  picture?: string;
}): Promise<string> {
  const secret = getSessionSecret();
  if (encoder.encode(secret).length < 32) {
    throw new Error("AUTH_SESSION_SECRET must be at least 32 bytes.");
  }
  const now = Math.floor(Date.now() / 1000);
  const payload: AuthSession = {
    email: user.email.trim().toLowerCase(),
    name: user.name,
    picture: user.picture,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const payloadB64 = encodeJsonBase64Url(payload);
  const sigB64 = await signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<AuthSession | null> {
  const payload = await verifySignedToken<AuthSession>(token);
  if (!payload || typeof payload.email !== "string" || typeof payload.exp !== "number") {
    return null;
  }
  if (payload.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }
  if (!isAllowedOwnerEmail(payload.email)) {
    return null;
  }
  return payload;
}

export async function getSessionFromRequest(req: NextRequest): Promise<AuthSession | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function requireApiSession(
  req: NextRequest
): Promise<{ session: AuthSession; response: null } | { session: null; response: NextResponse }> {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return {
      session: null,
      response: NextResponse.json({ error: "Authentication required." }, { status: 401 }),
    };
  }
  return { session, response: null };
}

export async function createOAuthStateToken(next: string): Promise<{
  state: string;
  nonce: string;
}> {
  const secret = getSessionSecret();
  if (encoder.encode(secret).length < 32) {
    throw new Error("AUTH_SESSION_SECRET must be at least 32 bytes.");
  }
  const randomBytes = new Uint8Array(24);
  crypto.getRandomValues(randomBytes);
  const nonce = bytesToBase64Url(randomBytes);
  const payload: OAuthStatePayload = {
    nonce,
    next,
    exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS,
  };
  const payloadB64 = encodeJsonBase64Url(payload);
  const sigB64 = await signPayload(payloadB64, secret);
  return { state: `${payloadB64}.${sigB64}`, nonce };
}

export async function verifyOAuthStateToken(
  state: string | null | undefined,
  expectedNonce: string | null | undefined
): Promise<OAuthStatePayload | null> {
  if (!state || !expectedNonce) return null;
  const payload = await verifySignedToken<OAuthStatePayload>(state);
  if (!payload || typeof payload.nonce !== "string" || typeof payload.exp !== "number") {
    return null;
  }
  if (payload.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }
  const a = encoder.encode(payload.nonce);
  const b = encoder.encode(expectedNonce);
  if (!constantTimeEqual(a, b)) {
    return null;
  }
  return payload;
}

export async function createHandoffToken(
  user: { email: string; name?: string; picture?: string },
  nextPath: string
): Promise<string> {
  const secret = getSessionSecret();
  if (encoder.encode(secret).length < 32) {
    throw new Error("AUTH_SESSION_SECRET must be at least 32 bytes.");
  }
  const safePath = nextPath.startsWith("/") && !nextPath.startsWith("//") ? nextPath : "/";
  const payload: HandoffPayload = {
    email: user.email.trim().toLowerCase(),
    name: user.name,
    picture: user.picture,
    next: safePath,
    exp: Math.floor(Date.now() / 1000) + HANDOFF_TTL_SECONDS,
  };
  const payloadB64 = encodeJsonBase64Url(payload);
  const sigB64 = await signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export async function verifyHandoffToken(
  token: string | null | undefined
): Promise<HandoffPayload | null> {
  const payload = await verifySignedToken<HandoffPayload>(token);
  if (!payload || typeof payload.email !== "string" || typeof payload.exp !== "number") {
    return null;
  }
  if (payload.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }
  if (!isAllowedOwnerEmail(payload.email)) {
    return null;
  }
  return payload;
}

export function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
  return proto === "https" || process.env.NODE_ENV === "production";
}
