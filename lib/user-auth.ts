import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { cookies } from "next/headers";
import { pgBase, pgSql } from "./cloudbase-pg";
import { feedbackConfigured } from "./feedback";
import { AppError } from "./errors";
import { USER_SESSION_SECONDS } from "./session-policy";
import { AuthIntent, newPassword } from "./auth-input";
export const USER_COOKIE = "campus_user",
  OTP_COOKIE = "campus_otp";
type Credentials = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  sub: string;
  email: string;
  expires: number;
};
type Challenge = {
  intent?: AuthIntent;
  email: string;
  verification_id: string;
  is_user: boolean;
  device: string;
  expires: number;
};
export const userCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};
function key() {
  if ((process.env.SESSION_SECRET?.length || 0) < 32)
    throw new AppError(503, "用户会话密钥尚未配置。");
  return createHash("sha256").update(process.env.SESSION_SECRET!).digest();
}
export function encryptUserData(value: unknown, purpose: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(purpose));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
    "base64url",
  );
}
export function decryptUserData<T>(value: string, purpose: string): T {
  try {
    const bytes = Buffer.from(value, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key(),
      bytes.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(28)),
        decipher.final(),
      ]).toString(),
    );
  } catch {
    throw new AppError(401, "会话已失效，请重新登录。");
  }
}
export const sessionHash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const maskEmail = (email: string) => {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 2)}***@${domain}`;
};
export async function cloudAuth(
  path: string,
  body?: unknown,
  accessToken?: string,
  device?: string,
  operation?: "password" | "register" | "reset",
) {
  let response: Response;
  try {
    response = await fetch(pgBase() + "/auth/v1/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(device ? { "x-device-id": device } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new AppError(504, "邮箱登录服务连接超时，请稍后重试。");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const description =
      `${data.error || ""} ${data.error_description || data.message || ""}`.toLowerCase();
    if (/captcha/.test(description))
      throw new AppError(
        429,
        "邮箱服务要求额外的人机验证，请稍后再试或联系维护者。",
      );
    if (/password_not_set/.test(description))
      throw new AppError(401, "该账号尚未设置密码，请使用验证码登录，或通过“设置／找回密码”设置。");
    if (/weak_password|invalid_password_format/.test(description))
      throw new AppError(400, "密码强度不足，请使用8～64位大小写字母、数字及特殊字符的组合。");
    if (
      /provider|disabled|unimplemented|smtp|channel|not configured/.test(
        description,
      )
    )
      throw new AppError(
        503,
        operation === "password"
          ? "CloudBase 账号密码登录尚未开启，请维护者在身份认证中开启账号密码登录。"
          : "CloudBase 邮箱验证码或发信服务尚未开启，请维护者在控制台配置邮箱登录及邮件代发。",
      );
    if (response.status === 429 || /rate|resource_exhausted/.test(description))
      throw new AppError(429, "发送或验证过于频繁，请稍后重试。");
    if (response.status >= 500)
      throw new AppError(503, "CloudBase 邮箱服务暂时不可用，请稍后重试。");
    if (operation === "password")
      throw new AppError(401, "邮箱或密码错误，请重试，也可以使用验证码登录。");
    if (operation === "register" && /already|registered|failed_precondition/.test(description))
      throw new AppError(409, "该邮箱已注册，请直接登录。");
    throw new AppError(401, "验证码或登录状态无效，请检查验证码或重新获取。");
  }
  return data;
}
export async function sendEmailCode(email: string, intent: AuthIntent = "login"): Promise<Challenge> {
  if (!feedbackConfigured())
    throw new AppError(503, "邮箱登录需要已配置的 CloudBase PostgreSQL 环境。");
  const device = randomBytes(16).toString("hex");
  const data = await cloudAuth(
    "verification",
    { email, target: "ANY", ...(intent === "reset" ? { usage: "RECOVERY" } : {}) },
    undefined,
    device,
  );
  if (typeof data.verification_id !== "string")
    throw new AppError(
      502,
      "邮箱服务没有返回验证码凭据，请联系维护者检查配置。",
    );
  return {
    intent,
    email,
    device,
    verification_id: data.verification_id,
    is_user: data.is_user === true,
    expires: Date.now() + Math.min(data.expires_in || 600, 600) * 1000,
  };
}
export async function verifyEmailCode(challenge: Challenge, code: string, intent: AuthIntent = "login", password?: string) {
  if ((challenge.intent || "login") !== intent)
    throw new AppError(400, "验证码用途不匹配，请在当前入口重新获取。");
  if (challenge.expires < Date.now())
    throw new AppError(401, "验证码已过期，请重新获取。");
  if (intent !== "login") newPassword.parse(password);
  if (intent === "register" && challenge.is_user)
    throw new AppError(409, "该邮箱已注册，请直接登录，或设置／找回密码。");
  if (intent !== "register" && !challenge.is_user)
    throw new AppError(401, "请先注册账号并验证邮箱，再登录。");
  const verified = await cloudAuth(
    "verification/verify",
    { verification_id: challenge.verification_id, verification_code: code },
    undefined,
    challenge.device,
  );
  if (!verified.verification_token)
    throw new AppError(502, "验证码验证响应异常，请重新获取。");
  if (intent === "reset") {
    await cloudAuth("reset", {
      email: challenge.email,
      new_password: password,
      verification_token: verified.verification_token,
    }, undefined, challenge.device, "reset");
    // A password reset invalidates every local session as well as upstream tokens.
    // Resolve the verified identity with the new password before revoking sessions.
    const login = await cloudAuth("signin", { username: challenge.email, password }, undefined, challenge.device, "password");
    const identity = await cloudAuth("token/introspect", undefined, login.access_token, challenge.device);
    if (!identity.sub || identity.sub !== login.sub) throw new AppError(401, "无法验证登录用户，请重新登录。");
    await pgSql("delete from public.campus_user_sessions where user_id=$1", [identity.sub]);
    return createUserSession(login, challenge.email, challenge.device);
  }
  const login = await cloudAuth(
    intent === "register" ? "signup" : "signin",
    {
      ...(intent === "register" ? { email: challenge.email, password } : {}),
      verification_token: verified.verification_token,
    },
    undefined,
    challenge.device,
    intent === "register" ? "register" : undefined,
  );
  return createUserSession(login, challenge.email, challenge.device);
}
export async function passwordLogin(email: string, password: string) {
  if (!feedbackConfigured()) throw new AppError(503, "账号登录需要已配置的 CloudBase PostgreSQL 环境。");
  const device = randomBytes(16).toString("hex");
  const login = await cloudAuth("signin", { username: email, password }, undefined, device, "password");
  return createUserSession(login, email, device);
}
async function createUserSession(login: Pick<Credentials, "access_token" | "refresh_token" | "sub" | "expires_in">, email: string, device: string) {
  if (typeof login.access_token !== "string" || !login.access_token || typeof login.refresh_token !== "string" || !login.refresh_token || typeof login.sub !== "string" || !login.sub)
    throw new AppError(502, "邮箱登录响应不完整，请重试。");
  const verifiedUser = await cloudAuth(
    "token/introspect",
    undefined,
    login.access_token,
    device,
  );
  if (!verifiedUser.sub || verifiedUser.sub !== login.sub)
    throw new AppError(401, "无法验证登录用户，请重新登录。");
  const token = randomBytes(32).toString("base64url");
  const credentials: Credentials = {
    access_token: login.access_token,
    refresh_token: login.refresh_token,
    sub: login.sub,
    expires_in: login.expires_in,
    email,
    expires: Date.now() + Math.min(login.expires_in || 7200, 86400) * 1000,
  };
  await pgSql("delete from public.campus_user_sessions where expires_at<now()");
  await pgSql(
    "insert into public.campus_user_sessions(id,user_id,secret,expires_at) values($1,$2,$3,now()+($4::int * interval '1 second'))",
    [
      sessionHash(token),
      login.sub,
      encryptUserData(credentials, "session"),
      USER_SESSION_SECONDS,
    ],
  );
  return { token, user: { id: login.sub as string, email: maskEmail(email) } };
}
export async function currentUser() {
  const token = (await cookies()).get(USER_COOKIE)?.value;
  if (!token) return null;
  if (!/^[\w-]{43}$/.test(token)) throw new AppError(401, "请重新登录。");
  const hash = sessionHash(token);
  const rows = await pgSql(
    "select user_id,secret from public.campus_user_sessions where id=$1 and expires_at>now()",
    [hash],
  );
  if (!rows.length) throw new AppError(401, "登录已过期，请重新登录。");
  let credentials = decryptUserData<Credentials>(rows[0].secret, "session");
  if (credentials.expires < Date.now() + 30000) {
    const refreshed = await cloudAuth("token", {
      grant_type: "refresh_token",
      refresh_token: credentials.refresh_token,
    });
    if (!refreshed.access_token)
      throw new AppError(401, "登录已过期，请重新登录。");
    credentials = {
      ...credentials,
      ...refreshed,
      expires: Date.now() + (refreshed.expires_in || 7200) * 1000,
    };
    await pgSql(
      "update public.campus_user_sessions set secret=$1 where id=$2",
      [encryptUserData(credentials, "session"), hash],
    );
  }
  const verified = await cloudAuth(
    "token/introspect",
    undefined,
    credentials.access_token,
  );
  if (!verified.sub || verified.sub !== rows[0].user_id)
    throw new AppError(401, "登录已失效，请重新登录。");
  await pgSql(
    "update public.campus_user_sessions set expires_at=now()+($2::int * interval '1 second') where id=$1",
    [hash, USER_SESSION_SECONDS],
  );
  return { id: verified.sub as string, email: maskEmail(credentials.email) };
}
export async function requireUser() {
  const user = await currentUser();
  if (!user) throw new AppError(401, "请先登录账号。");
  return user;
}
export async function logoutUser() {
  const token = (await cookies()).get(USER_COOKIE)?.value;
  if (!token) return;
  const hash = sessionHash(token);
  const rows = await pgSql(
    "select secret from public.campus_user_sessions where id=$1",
    [hash],
  );
  await pgSql("delete from public.campus_user_sessions where id=$1", [hash]);
  if (rows[0]) {
    try {
      const data = decryptUserData<Credentials>(rows[0].secret, "session");
      await cloudAuth("user/signout", {}, data.access_token);
    } catch {
      /* Local session is revoked even when upstream signout is unavailable. */
    }
  }
}
