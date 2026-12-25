import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const harness = vi.hoisted(() => ({
  sql: vi.fn(),
  jar: {} as Record<string, string>,
}));
vi.mock("../lib/cloudbase-pg", () => ({
  pgBase: () => "https://auth.test",
  pgSql: harness.sql,
}));
vi.mock("../lib/feedback", () => ({ feedbackConfigured: () => true }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      harness.jar[name] ? { value: harness.jar[name] } : undefined,
  }),
}));
import {
  encryptUserData,
  decryptUserData,
  sendEmailCode,
  verifyEmailCode,
  passwordLogin,
  currentUser,
  logoutUser,
  sessionHash,
  USER_COOKIE,
} from "../lib/user-auth";
import { USER_SESSION_SECONDS } from "../lib/session-policy";
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", "auth-test-secret-".repeat(4));
  harness.sql.mockReset();
  harness.jar = {};
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("邮箱登录与用户会话", () => {
  it("加密数据不含明文且不能跨用途或篡改使用", () => {
    const sealed = encryptUserData({ access: "private-token" }, "session");
    expect(sealed).not.toContain("private-token");
    expect(decryptUserData(sealed, "session")).toEqual({
      access: "private-token",
    });
    expect(() => decryptUserData(sealed, "otp")).toThrow("会话已失效");
    expect(() => decryptUserData("changed" + sealed, "session")).toThrow();
  });
  it("发送失败明确提示配置，不报告发送成功", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json(
          {
            error: "provider_not_found",
            error_description: "email provider not configured",
          },
          400,
        ),
      ),
    );
    await expect(sendEmailCode("student@example.com")).rejects.toThrow(
      "尚未开启",
    );
  });
  it("真实发码返回挑战，验证码凭据不等于登录会话", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({ verification_id: "challenge", is_user: false, expires_in: 600 }),
      ),
    );
    const challenge = await sendEmailCode("student@example.com");
    expect(challenge.verification_id).toBe("challenge");
    expect(challenge.is_user).toBe(false);
    expect(harness.sql).not.toHaveBeenCalled();
  });
  it.each([true, false])(
    "验证后按明确用途登录或注册，持久化加密会话：existing=%s",
    async (existing) => {
      const calls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          calls.push(url);
          if (url.endsWith("/verification/verify"))
            return json({ verification_token: "verified" });
          if (url.endsWith("/token/introspect"))
            return json({ sub: "real-user" });
          return json({
            access_token: "access-private",
            refresh_token: "refresh-private",
            sub: "real-user",
            expires_in: 7200,
          });
        }),
      );
      harness.sql.mockResolvedValue([]);
      const result = await verifyEmailCode(
        {
          email: "student@example.com",
          verification_id: "challenge",
          is_user: existing,
          device: "device",
          expires: Date.now() + 60000,
          intent: existing ? "login" : "register",
        },
        "123456",
        existing ? "login" : "register",
        existing ? undefined : "TestPass@123",
      );
      expect(calls[1]).toBe(
        `https://auth.test/auth/v1/${existing ? "signin" : "signup"}`,
      );
      expect(result.user.id).toBe("real-user");
      expect(result.user.email).toBe("st***@example.com");
      const persisted = harness.sql.mock.calls[1][1];
      expect(persisted[0]).toBe(sessionHash(result.token));
      expect(persisted[2]).not.toContain("access-private");
      expect(persisted[3]).toBe(USER_SESSION_SECONDS);
      expect(
        decryptUserData<{ access_token: string }>(persisted[2], "session")
          .access_token,
      ).toBe("access-private");
    },
  );
  it("未知邮箱不能通过验证码登录自动注册", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(verifyEmailCode({email:"new@example.com",is_user:false,device:"d",verification_id:"v",expires:Date.now()+60000,intent:"login"},"123456")).rejects.toThrow("先注册");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("注册验证码不能跨用途用于登录，注册必须提供合规密码", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const challenge = {email:"new@example.com",is_user:false,device:"d",verification_id:"v",expires:Date.now()+60000,intent:"register" as const};
    await expect(verifyEmailCode(challenge,"123456","login")).rejects.toThrow("用途不匹配");
    await expect(verifyEmailCode(challenge,"123456","register")).rejects.toThrow();
    await expect(verifyEmailCode(challenge,"123456","register","weak")).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("注册时验证码错误不调用signup或写入会话", async () => {
    const fetcher = vi.fn(async () => json({error:"invalid_argument"},400)); vi.stubGlobal("fetch",fetcher);
    await expect(verifyEmailCode({email:"new@example.com",is_user:false,device:"d",verification_id:"v",expires:Date.now()+60000,intent:"register"},"000000","register","TestPass@123")).rejects.toThrow("验证码");
    expect(fetcher).toHaveBeenCalledOnce(); expect(harness.sql).not.toHaveBeenCalled();
  });
  it("密码通过CloudBase登录并核验身份，不保存密码", async () => {
    const fetcher=vi.fn(async(url:string)=>url.endsWith("/introspect")?json({sub:"real-user"}):json({sub:"real-user",access_token:"a",refresh_token:"r",expires_in:7200}));
    vi.stubGlobal("fetch",fetcher); harness.sql.mockResolvedValue([]);
    const result=await passwordLogin("student@example.com","TestPass@123");
    expect(JSON.parse((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1].body as string)).toEqual({username:"student@example.com",password:"TestPass@123"});
    expect(result.user.id).toBe("real-user");
    expect(JSON.stringify(decryptUserData(harness.sql.mock.calls[1][1][2],"session"))).not.toContain("TestPass@123");
  });
  it.each([
    ["invalid_password","邮箱或密码错误"],
    ["password_not_set","尚未设置密码"],
    ["provider_not_enabled","账号密码登录尚未开启"],
  ])("密码登录错误%s给出准确提示", async(error,message)=>{
    vi.stubGlobal("fetch",vi.fn(async()=>json({error},400)));
    await expect(passwordLogin("student@example.com","wrong")).rejects.toThrow(message);
    expect(harness.sql).not.toHaveBeenCalled();
  });
  it("重置密码需验证码，成功后撤销所有旧会话并创建新会话",async()=>{
    const calls: {url:string;body:Record<string,unknown>}[]=[];
    vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
      calls.push({url,body:init.body?JSON.parse(init.body as string):{}});
      if(url.endsWith("/verification/verify"))return json({verification_token:"verified"});
      if(url.endsWith("/reset"))return json({});
      if(url.endsWith("/introspect"))return json({sub:"real-user"});
      return json({sub:"real-user",access_token:"a",refresh_token:"r",expires_in:7200});
    }));harness.sql.mockResolvedValue([]);
    await verifyEmailCode({email:"student@example.com",is_user:true,device:"d",verification_id:"v",expires:Date.now()+60000,intent:"reset"},"123456","reset","NewPass@123");
    expect(calls[1].url).toMatch(/\/reset$/);
    expect(calls[1].body).toEqual({email:"student@example.com",new_password:"NewPass@123",verification_token:"verified"});
    expect(harness.sql.mock.calls[0]).toEqual(["delete from public.campus_user_sessions where user_id=$1",["real-user"]]);
  });
  it("验证码过期时不调用上游", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(
      verifyEmailCode(
        {
          email: "student@example.com",
          verification_id: "old",
          device: "d",
          is_user: true,
          expires: 0,
        },
        "123456",
      ),
    ).rejects.toThrow("已过期");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("没有用户cookie时是游客，不能复用管理员cookie", async () => {
    harness.jar.campus_admin = "admin-token";
    expect(await currentUser()).toBeNull();
    expect(harness.sql).not.toHaveBeenCalled();
  });
  it("必须由CloudBase核验当前session用户，拒绝身份不匹配", async () => {
    harness.jar[USER_COOKIE] = "a".repeat(43);
    harness.sql.mockResolvedValue([
      {
        user_id: "real-user",
        secret: encryptUserData(
          {
            access_token: "token",
            refresh_token: "r",
            email: "student@example.com",
            expires: Date.now() + 600000,
          },
          "session",
        ),
      },
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ sub: "different-user" })),
    );
    await expect(currentUser()).rejects.toThrow("已失效");
    expect(harness.sql).toHaveBeenCalledOnce();
  });
  it("过期访问令牌刷新后仍须核验用户身份", async () => {
    harness.jar[USER_COOKIE] = "a".repeat(43);
    harness.sql
      .mockResolvedValueOnce([
        {
          user_id: "real-user",
          secret: encryptUserData(
            {
              access_token: "old",
              refresh_token: "r",
              email: "student@example.com",
              expires: 0,
            },
            "session",
          ),
        },
      ])
      .mockResolvedValue([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/token")
          ? json({
              access_token: "fresh",
              refresh_token: "new-r",
              expires_in: 7200,
            })
          : json({ sub: "real-user" }),
      ),
    );
    expect((await currentUser())?.id).toBe("real-user");
    expect(harness.sql.mock.calls[1][0]).toContain(
      "update public.campus_user_sessions",
    );
  });
  it("即使上游退出暂时失败，也撤销本站会话", async () => {
    harness.jar[USER_COOKIE] = "a".repeat(43);
    harness.sql
      .mockResolvedValueOnce([
        { secret: encryptUserData({ access_token: "token" }, "session") },
      ])
      .mockResolvedValue([]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({}, 503)),
    );
    await logoutUser();
    expect(harness.sql.mock.calls[1][0]).toContain(
      "delete from public.campus_user_sessions",
    );
  });
});
