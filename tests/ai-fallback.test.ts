import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ menu: vi.fn(), ai: vi.fn(), enabled: false, db: false }));
vi.mock("../lib/db", () => ({ dbConfigured: () => mocks.db, getMenu: mocks.menu }));
vi.mock("../lib/ai", () => ({ aiConfigured: () => mocks.enabled, aiJson: mocks.ai }));
vi.mock("../lib/feedback", () => ({ feedbackSummaries: async () => ({}) }));

import { runRecommendation } from "../lib/recommendation";
import { defaultConstraints, type MenuItem } from "../lib/types";
import { defaultComposition } from "../lib/meal-types";
import { AppError } from "../lib/errors";

const item = (o: Partial<MenuItem> & { id: string; name: string; price: number | null }): MenuItem => ({
  canteen: "本部南区", location: "食堂1楼 · A店", spice: null, ingredients: [],
  ingredients_verified: false, source_id: "t", source_label: "t",
  verified_at: "2026-10-29T00:00:00.000Z", category: "main", ...o,
} as MenuItem);

const menu = [
  item({ id: "m1", name: "劲脆鸡腿堡+薯条+可乐", price: 13, meal_kind: "combo", combo_verified: true, combo_parts: { main: 1, snack: 1, drink: 1 } }),
  item({ id: "m2", name: "炒饭", price: 10, category: "main" }),
  item({ id: "s1", name: "薯条", price: 6, category: "snack" }),
  item({ id: "d1", name: "可乐", price: 3, category: "drink" }),
  // 第二家店：保证候选数 > 3，主推荐挑完之后还留有备选
  item({ id: "m3", name: "拌面", price: 9, category: "main", location: "食堂2楼 · B店" }),
  item({ id: "s2", name: "鸡块", price: 5, category: "snack", location: "食堂2楼 · B店" }),
  item({ id: "d2", name: "豆浆", price: 2, category: "drink", location: "食堂2楼 · B店" }),
];

const input = (over: any = {}) => ({
  mode: "live" as const,
  message: "25元，要汉堡，一份主食一份配菜一份饮料",
  constraints: { ...defaultConstraints, budget: 25 },
  recommendationType: "bundle" as const,
  fulfillment: "delivery" as const,
  composition: defaultComposition,
  seenIds: [], seenBundleIds: [], refresh: false, ...over,
});

describe("AI 抖动时的降级", () => {
  beforeEach(() => { mocks.menu.mockResolvedValue(menu); mocks.ai.mockReset(); mocks.enabled = true; mocks.db = true; });

  it("排序阶段模型没输出（思考占满额度）时，按规则给出结果而不是 502", async () => {
    mocks.ai.mockResolvedValueOnce({ budget: 25, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null });
    mocks.ai.mockRejectedValueOnce(new AppError(502, "AI 返回格式异常或未完成，请重试。"));
    const out = await runRecommendation(input());
    expect(out.status).toBe("ok");
    // 提取那次确实调了 AI，所以 engine 仍是 ai；但挑选是规则做的
    expect(out.engine).toBe("ai");
    expect(out.aiFallback).toBe(true);
    expect(out.bundles!.length).toBeGreaterThan(0);
    expect(out.message).toContain("按规则挑选");
  });

  it("连需求提取都失败时，用本地规则继续出结果", async () => {
    mocks.ai.mockRejectedValue(new AppError(504, "AI 响应超时或连接失败，请重试。"));
    const out = await runRecommendation(input());
    expect(out.status).toBe("ok");
    expect(out.engine).toBe("rules");
    expect(out.aiFallback).toBe(true);
    expect(out.bundles!.length).toBeGreaterThan(0);
  });

  it("模型返回空数组时，给可操作提示而不是报错", async () => {
    mocks.ai.mockResolvedValueOnce({ budget: 25, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null });
    mocks.ai.mockResolvedValueOnce({ ids: [] });
    const out = await runRecommendation(input());
    expect(out.status).toBe("empty");
    expect(out.message).toContain("候选");
  });

  it("正常结果会附带备选（一家店拿齐 / 最便宜）", async () => {
    mocks.enabled = false; // 走规则分支，不依赖模型给的 id
    const out = await runRecommendation(input({ mode: "demo", message: "25元，一份主食一份配菜一份饮料" }));
    expect(out.status).toBe("ok");
    expect(out.bundles!.length).toBeGreaterThan(0);
    expect(out.strategies?.length).toBeGreaterThan(0);
    const kinds = out.strategies!.map((s) => s.kind);
    expect(new Set(kinds).size).toBe(kinds.length); // 三种走法不重复
    for (const s of out.strategies!) {
      expect(s.label.length).toBeGreaterThan(0);
      const b = s.bundles[0];
      expect(b.totalCents).toBeGreaterThan(0);
      expect(b.items.length).toBeGreaterThan(0);
    }
    // 策略里不能和主推荐重复
    const main = new Set(out.bundles!.map((b) => b.id));
    for (const s of out.strategies!) expect(main.has(s.bundles[0].id)).toBe(false);
  });

  it("模型编造候选以外的 ID 仍然必须上抛（安全校验不能降级）", async () => {
    mocks.ai.mockResolvedValueOnce({ budget: 25, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null });
    mocks.ai.mockResolvedValueOnce({ ids: ["编造的"] });
    await expect(runRecommendation(input())).rejects.toMatchObject({ status: 502 });
  });
});
