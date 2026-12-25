import { describe, it, expect, vi, afterEach } from "vitest";
import {
  authConfigured,
  makeToken,
  validToken,
  sameOrigin,
  rateLimit,
} from "../lib/auth";
import { aiJson } from "../lib/ai";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("维护入口与模型故障", () => {
  it("未配置口令时不能产生会话", () => {
    vi.stubEnv("ADMIN_PASSWORD", "");
    vi.stubEnv("SESSION_SECRET", "");
    expect(authConfigured()).toBe(false);
    expect(() => makeToken()).toThrow();
    expect(validToken("a.b")).toBe(false);
  });
  it("验证签名并拒绝伪造、过期会话", () => {
    vi.stubEnv("ADMIN_PASSWORD", "a".repeat(32));
    vi.stubEnv("SESSION_SECRET", "b".repeat(32));
    const token = makeToken();
    expect(validToken(token)).toBe(true);
    expect(validToken(token + "x")).toBe(false);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 9 * 60 * 60 * 1000);
    expect(validToken(token)).toBe(false);
  });
  it("拒绝跨站写入和无来源请求", () => {
    vi.stubEnv("SITE_URL", "https://food.example");
    expect(() =>
      sameOrigin(
        new Request("https://food.example/api/admin/confirm", {
          headers: { origin: "https://evil.example" },
        }),
      ),
    ).toThrow();
    expect(() =>
      sameOrigin(new Request("https://food.example/api/admin/confirm")),
    ).toThrow();
    expect(() =>
      sameOrigin(
        new Request("https://food.example/api/admin/confirm", {
          headers: { origin: "https://food.example" },
        }),
      ),
    ).not.toThrow();
  });
  it("频繁操作会被实例级限流", () => {
    const key = crypto.randomUUID();
    rateLimit(key, 1);
    expect(() => rateLimit(key, 1)).toThrow();
  });
  it("开发服务器归一化 localhost 后仍允许浏览器实际 Host", () => {
    vi.stubEnv("SITE_URL", "");
    expect(() =>
      sameOrigin(
        new Request("http://localhost:3000/api/recommend", {
          headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
        }),
      ),
    ).not.toThrow();
  });
  it.each(["http://localhost:3000", "http://127.0.0.1:3000"])("配置本地地址时兼容本站回环别名：%s", origin => {
    vi.stubEnv("SITE_URL", "http://127.0.0.1:3000");
    expect(()=>sameOrigin(new Request("http://localhost:3000/api/orders", {
      headers: { host: new URL(origin).host, origin },
    }))).not.toThrow();
  });
  it.each([
    ["http://localhost:3001", "localhost:3000"],
    ["https://localhost:3000", "localhost:3000"],
    ["http://localhost.evil.example:3000", "localhost:3000"],
    ["http://localhost:3000", "evil.example:3000"],
    ["http://localhost:3000/path", "localhost:3000"],
    ["null", "localhost:3000"],
    ["", "localhost:3000"],
  ])("回环兼容仍拒绝错误协议、端口、Host或来源：%s", (origin,host) => {
    vi.stubEnv("SITE_URL", "http://127.0.0.1:3000");
    expect(()=>sameOrigin(new Request("http://localhost:3000/api/orders",{headers:{host,origin}}))).toThrow("请求来源无效");
  });
  it("公网SITE_URL不允许回环地址绕过来源验证",()=>{
    vi.stubEnv("SITE_URL","https://food.example");
    expect(()=>sameOrigin(new Request("http://localhost:3000/api/orders",{headers:{host:"localhost:3000",origin:"http://localhost:3000"}}))).toThrow("请求来源无效");
  });
  it("模型未配置明确失败", async () => {
    vi.stubEnv("AI_API_KEY", "");
    await expect(aiJson("", "")).rejects.toThrow("尚未配置");
  });
  it("模型超时、无效JSON和服务故障有可重试提示", async () => {
    vi.stubEnv("AI_API_KEY", "test");
    vi.stubEnv("AI_TEXT_MODEL", "test");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("timeout", "TimeoutError")),
    );
    await expect(aiJson("", "")).rejects.toThrow("超时");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ choices: [{ message: { content: "invalid" } }] }),
          ),
        ),
    );
    await expect(aiJson("", "")).rejects.toThrow("格式异常");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("private upstream error", { status: 500 }),
        ),
    );
    await expect(aiJson("", "")).rejects.toThrow("不可用");
  });
});
