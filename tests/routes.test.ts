import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import sharp from "sharp";
const session = vi.hoisted(() => ({ token: undefined as string | undefined }));
const database = vi.hoisted(() => ({
  configured: false,
  getMenu: vi.fn(),
  uploadSource: vi.fn(),
  saveDraft: vi.fn(),
  confirmDraft: vi.fn(),
  downloadSource: vi.fn(),
  listImports: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => (session.token ? { value: session.token } : undefined),
  }),
}));
vi.mock("../lib/db", () => ({
  ...database,
  dbConfigured: () => database.configured,
  menuKey: (
    x: { name: string; canteen: string; location: string | null },
    dataset: string,
  ) => [dataset, x.canteen, x.location, x.name].join("|"),
}));
// Deterministic engine behavior; public account/key gating is covered by byok-routes.test.ts.
import { runRecommendation } from "../lib/recommendation";
import { recommendRequestSchema } from "../lib/types";
import { apiError } from "../lib/errors";
async function recommend(request:Request){try{return Response.json(await runRecommendation(recommendRequestSchema.parse(await request.json())));}catch(e){return apiError(e);}}
import { POST as recognize } from "../app/api/admin/recognize/route";
import { POST as confirm } from "../app/api/admin/confirm/route";
import { POST as preview } from "../app/api/admin/imports/preview/route";
import { GET as template } from "../app/api/admin/imports/template/route";
import {
  POST as login,
  DELETE as logout,
} from "../app/api/admin/session/route";
import { GET as source } from "../app/api/admin/source/[id]/route";
import { makeToken } from "../lib/auth";
import { AppError } from "../lib/errors";
import { defaultConstraints } from "../lib/types";
import { sampleMenu } from "../lib/sample-menu";
const origin = "https://food.test";
const json = (data: unknown) =>
  new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
function post(path: string, data: unknown) {
  return new Request(origin + path, {
    method: "POST",
    headers: {
      origin,
      "Content-Type": "application/json",
      "x-forwarded-for": crypto.randomUUID(),
    },
    body: JSON.stringify(data),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SITE_URL", origin);
  vi.stubEnv("ADMIN_PASSWORD", "test-admin-".repeat(4));
  vi.stubEnv("SESSION_SECRET", "test-session-".repeat(4));
  for (const key of [
    "AI_API_KEY",
    "AI_TEXT_MODEL",
    "AI_VISION_API_KEY",
    "AI_VISION_MODEL",
  ])
    vi.stubEnv(key, "");
  session.token = undefined;
  database.configured = false;
  database.getMenu.mockResolvedValue([]);
  database.uploadSource.mockResolvedValue("cloud://private/source");
  database.saveDraft.mockResolvedValue(undefined);
  database.confirmDraft.mockResolvedValue({ ok: true, count: 1, skipped: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("维护与推荐路由", () => {
  it("登录签发 HttpOnly 会话，退出清除 Cookie", async () => {
    expect(
      (await login(post("/api/admin/session", { password: "wrong" }))).status,
    ).toBe(401);
    const response = await login(
      post("/api/admin/session", { password: process.env.ADMIN_PASSWORD }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("SameSite=strict");
    expect(
      (
        await logout(
          new Request(origin, { method: "DELETE", headers: { origin } }),
        )
      ).headers.get("set-cookie"),
    ).toContain("Max-Age=0");
  });
  it("所有文件和导入接口要求管理员会话", async () => {
    expect((await recognize(post("/api/admin/recognize", {}))).status).toBe(
      401,
    );
    expect((await confirm(post("/api/admin/confirm", {}))).status).toBe(401);
    expect((await preview(post("/api/admin/imports/preview", {}))).status).toBe(
      401,
    );
    expect((await template(new Request(origin))).status).toBe(401);
    expect(
      (
        await source(new Request(origin), {
          params: Promise.resolve({ id: "invalid" }),
        })
      ).status,
    ).toBe(401);
  });
  it("真实空菜单不会回退成示例", async () => {
    const response = await recommend(
      post("/api/recommend", { mode: "live", constraints: defaultConstraints }),
    );
    const body = await response.json();
    expect(body.mode).toBe("live");
    expect(body.items).toEqual([]);
  });
  it("示例菜单缺少预算先追问，并区分规则引擎", async () => {
    const body = await (
      await recommend(
        post("/api/recommend", {
          mode: "demo",
          constraints: defaultConstraints,
        }),
      )
    ).json();
    expect(body.status).toBe("clarify");
    expect(body.engine).toBe("rules");
  });
  it("规则示例保留明确预算，并按菜名初标给出不辣候选", async () => {
    const body = await (
      await recommend(
        post("/api/recommend", {
          mode: "demo",
          constraints: { ...defaultConstraints, budget: 10, spice: "none" },
        }),
      )
    ).json();
    expect(body.status).toBe("ok");
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(item.spice).toBe("none");
      expect(item.spice_source).toBe("name");
      expect(item.price).toBeLessThanOrEqual(10);
    }
  });
  it("网络示例也调用 AI，候选外 ID 明确拒绝", async () => {
    vi.stubEnv("AI_API_KEY", "test");
    vi.stubEnv("AI_TEXT_MODEL", "gpt-test");
    vi.stubEnv("AI_TEXT_PROTOCOL", "chat");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ids: ["fake", sampleMenu[0].id, sampleMenu[0].id],
                }),
              },
            },
          ],
        }),
      ),
    );
    const response = await recommend(
      post("/api/recommend", {
        mode: "demo",
        constraints: { ...defaultConstraints, budget: 20 },
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(502);
    expect(body.error).toContain("候选以外");
  });
  it("已配置云数据库时按指定数据集读取，不能用本地样本掩盖空库", async () => {
    database.configured = true;
    const body = await (
      await recommend(
        post("/api/recommend", {
          mode: "demo",
          constraints: { ...defaultConstraints, budget: 20 },
        }),
      )
    ).json();
    expect(database.getMenu).toHaveBeenCalledWith("demo");
    expect(body.items).toHaveLength(0);
  });
  it("未勾选校对不能调用数据库；重复确认明确返回409", async () => {
    session.token = makeToken();
    const data = {
      id: "11111111-1111-4111-8111-111111111111",
      items: [sampleMenu[0]],
      confirmed: false,
    };
    expect((await confirm(post("/api/admin/confirm", data))).status).toBe(400);
    expect(database.confirmDraft).not.toHaveBeenCalled();
    database.confirmDraft.mockRejectedValueOnce(new AppError(409, "已经确认"));
    expect(
      (await confirm(post("/api/admin/confirm", { ...data, confirmed: true })))
        .status,
    ).toBe(409);
  });
  it("损坏照片不上传到云存储", async () => {
    session.token = makeToken();
    const data = new FormData();
    data.set("canteen", "测试食堂");
    data.set(
      "photo",
      new File(["not image"], "bad.jpg", { type: "image/jpeg" }),
    );
    expect(
      (
        await recognize(
          new Request(origin, {
            method: "POST",
            headers: { origin },
            body: data,
          }),
        )
      ).status,
    ).toBe(400);
    expect(database.uploadSource).not.toHaveBeenCalled();
  });
  it("视觉未配置时，私有保存照片草稿供人工录入", async () => {
    session.token = makeToken();
    const bytes = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "#fff" },
    })
      .png()
      .toBuffer();
    const data = new FormData();
    data.set("canteen", "测试食堂");
    data.set(
      "photo",
      new File([new Uint8Array(bytes)], "menu.png", { type: "image/png" }),
    );
    const response = await recognize(
      new Request(origin, {
        method: "POST",
        headers: { origin, "x-forwarded-for": crypto.randomUUID() },
        body: data,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.items).toEqual([]);
    expect(body.warning).toContain("未配置");
    expect(database.uploadSource).toHaveBeenCalledWith(
      bytes,
      "source.png",
      "image/png",
    );
    expect(database.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "photo",
        dataset: "live",
        file_id: "cloud://private/source",
        file_name: "source.png",
        mime: "image/png",
      }),
    );
    expect(database.confirmDraft).not.toHaveBeenCalled();
  });
  it("表格错误保留草稿待校对，绝不直接发布", async () => {
    session.token = makeToken();
    const data = new FormData();
    data.set("dataset", "demo");
    data.set(
      "file",
      new File(["菜名,食堂,价格\n宫保鸡丁饭,示例窗口,错误价格"], "menu.csv", {
        type: "text/csv",
      }),
    );
    const response = await preview(
      new Request(origin, {
        method: "POST",
        headers: { origin, "x-forwarded-for": crypto.randomUUID() },
        body: data,
      }),
    );
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.issues[0]).toContain("价格格式有误");
    expect(database.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "table", dataset: "demo" }),
    );
    expect(database.confirmDraft).not.toHaveBeenCalled();
  });
});
