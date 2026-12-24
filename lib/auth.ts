import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { AppError } from "./errors";
export const COOKIE = "campus_admin";
const MAX_AGE = 60 * 60 * 8;
export function authConfigured() {
  return (
    (process.env.ADMIN_PASSWORD?.length || 0) >= 32 &&
    (process.env.SESSION_SECRET?.length || 0) >= 32
  );
}
export function equal(a: string, b: string) {
  const aa = Buffer.from(a),
    bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function sign(payload: string) {
  return createHmac("sha256", process.env.SESSION_SECRET!)
    .update(payload)
    .digest("base64url");
}
export function makeToken() {
  if (!authConfigured())
    throw new AppError(
      503,
      "维护入口尚未配置，请设置至少 32 位的管理员口令和会话密钥。",
    );
  const payload = `${Math.floor(Date.now() / 1000) + MAX_AGE}:${randomBytes(16).toString("hex")}`;
  return `${payload}.${sign(payload)}`;
}
export function validToken(token?: string) {
  if (!authConfigured() || !token) return false;
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length) return false;
  const expiry = Number(payload.split(":")[0]);
  return (
    Number.isFinite(expiry) &&
    expiry > Date.now() / 1000 &&
    expiry <= Date.now() / 1000 + MAX_AGE + 5 &&
    equal(signature, sign(payload))
  );
}
export async function isAdmin() {
  return validToken((await cookies()).get(COOKIE)?.value);
}
export async function requireAdmin() {
  if (!(await isAdmin())) throw new AppError(401, "请先登录维护入口。");
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  // Next's development server may normalize request.url to localhost even when
  // the browser used 127.0.0.1. Host is browser-controlled, unlike the Origin.
  const expected = process.env.SITE_URL
    ? new URL(process.env.SITE_URL).origin
    : `${url.protocol}//${request.headers.get("host") || url.host}`;
  if (origin === expected) return;
  // A configured local preview may be opened through either loopback alias.
  // Only accept this when the configured URL, actual Host and Origin are all
  // loopback, with identical protocol and port. Public deployments stay strict.
  try {
    const configured = new URL(expected);
    const source = new URL(origin || "");
    const actual = new URL(`${url.protocol}//${request.headers.get("host") || url.host}`);
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
    if (
      origin === source.origin &&
      [configured, source, actual].every(value =>
        loopback.has(value.hostname) &&
        value.protocol === configured.protocol && value.port === configured.port,
      )
    ) return;
  } catch { /* Missing, opaque or malformed origins are never trusted. */ }
  throw new AppError(403, "请求来源无效，请从本站页面重试。");
}
// A warm-instance guard, not a distributed Vercel firewall. See deployment notes.
const attempts = new Map<string, { count: number; until: number }>();
export function rateLimit(key: string, limit: number, duration = 60000) {
  const now = Date.now();
  if (attempts.size > 5000)
    for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  const entry = attempts.get(key);
  if (!entry || entry.until < now) {
    attempts.set(key, { count: 1, until: now + duration });
    return;
  }
  if (entry.count >= limit) throw new AppError(429, "操作太频繁，请稍后再试。");
  entry.count++;
}
export function clientKey(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local"
  );
}
