import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => ({
  current: vi.fn(),
  logout: vi.fn(),
  verify: vi.fn(),
  password: vi.fn(),
  jar: {} as Record<string, string>,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      auth.jar[name] ? { value: auth.jar[name] } : undefined,
  }),
}));
vi.mock("../lib/user-auth", () => ({
  currentUser: auth.current,
  logoutUser: auth.logout,
  verifyEmailCode: auth.verify,
  passwordLogin: auth.password,
  sessionHash: (value:string) => value,
  decryptUserData: () => ({ email: "student@example.com" }),
  USER_COOKIE: "campus_user",
  OTP_COOKIE: "campus_otp",
  userCookieOptions: {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    path: "/",
  },
}));
import { GET, DELETE } from "../app/api/auth/session/route";
import { POST as verify } from "../app/api/auth/verify/route";
import { POST as password } from "../app/api/auth/password/route";
import { USER_SESSION_SECONDS } from "../lib/session-policy";
import { AppError } from "../lib/errors";
beforeEach(() => {
  auth.current.mockReset();
  auth.logout.mockReset();
  auth.verify.mockReset();
  auth.password.mockReset();
  auth.jar = {};
  vi.stubEnv("SITE_URL", "https://food.test");
});
afterEach(() => vi.unstubAllEnvs());
const request = (origin = "https://food.test") =>
  new Request("https://food.test/api/auth/session", {
    method: "DELETE",
    headers: { Origin: origin },
  });
describe("长效用户Cookie", () => {
  it("有效用户读取会话时续期90天并保留HttpOnly属性", async () => {
    auth.jar.campus_user = "opaque-session";
    auth.current.mockResolvedValue({ id: "user", email: "st***@example.com" });
    const response = await GET();
    expect(response.headers.get("set-cookie")).toContain(
      `Max-Age=${USER_SESSION_SECONDS}`,
    );
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=lax");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      user: { id: "user", email: "st***@example.com" },
    });
  });
  it("游客和已失效会话不会续期", async () => {
    auth.current.mockResolvedValue(null);
    expect((await GET()).headers.get("set-cookie")).toBeNull();
    auth.jar.campus_user = "expired";
    auth.current.mockRejectedValue(new AppError(401, "已过期"));
    const response = await GET();
    expect(await response.json()).toEqual({ user: null });
    expect(response.headers.get("set-cookie")).toBeNull();
  });
  it("邮箱验证成功创建90天Cookie，不在JSON中暴露会话值", async () => {
    auth.jar.campus_otp = "sealed-challenge";
    auth.verify.mockResolvedValue({
      token: "private-session-token",
      user: { id: "user", email: "st***@example.com" },
    });
    const response = await verify(
      new Request("https://food.test/api/auth/verify", {
        method: "POST",
        headers: {
          Origin: "https://food.test",
          "Content-Type": "application/json",
          "x-forwarded-for": "verify-test",
        },
        body: JSON.stringify({ code: "123456", intent: "login" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain(
      `Max-Age=${USER_SESSION_SECONDS}`,
    );
    expect(JSON.stringify(await response.json())).not.toContain(
      "private-session-token",
    );
  });
  it("密码登录保留90天Cookie且JSON不返回令牌", async()=>{
    auth.password.mockResolvedValue({token:"private-token",user:{id:"user",email:"st***@example.com"}});
    const response=await password(new Request("https://food.test/api/auth/password",{method:"POST",headers:{Origin:"https://food.test","Content-Type":"application/json","x-forwarded-for":"password-test"},body:JSON.stringify({email:"Student@example.com",password:"TestPass@123"})}));
    expect(response.status).toBe(200);
    expect(auth.password).toHaveBeenCalledWith("student@example.com","TestPass@123");
    expect(response.headers.get("set-cookie")).toContain(`Max-Age=${USER_SESSION_SECONDS}`);
    expect(JSON.stringify(await response.json())).not.toContain("private-token");
  });
  it("注册缺少验证码或密码时拒绝，且不调用身份服务",async()=>{
    for(const body of [{intent:"register",password:"TestPass@123"},{intent:"register",code:"123456"},{code:"123456"}]){
      const response=await verify(new Request("https://food.test/api/auth/verify",{method:"POST",headers:{Origin:"https://food.test","Content-Type":"application/json","x-forwarded-for":"register-validation"},body:JSON.stringify(body)}));
      expect(response.status).toBe(400);
    }
    expect(auth.verify).not.toHaveBeenCalled();
  });
  it("跨站密码登录被拒绝",async()=>{
    const response=await password(new Request("https://food.test/api/auth/password",{method:"POST",headers:{Origin:"https://other.test"},body:JSON.stringify({email:"student@example.com",password:"p"})}));
    expect(response.status).toBe(403);expect(auth.password).not.toHaveBeenCalled();
  });
  it("退出仍撤销服务端会话，并清空Cookie", async () => {
    auth.logout.mockResolvedValue(undefined);
    const response = await DELETE(request());
    expect(auth.logout).toHaveBeenCalledOnce();
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
  it("不允许跨站退出", async () => {
    expect((await DELETE(request("https://other.test"))).status).toBe(403);
    expect(auth.logout).not.toHaveBeenCalled();
  });
});
