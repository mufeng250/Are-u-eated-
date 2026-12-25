import { describe, expect, it } from "vitest";
import { inferComboParts, missingParts, partsOf, type Composition } from "@/lib/meal-types";
import { planBundles, sameStoreCandidates, bundleCandidates, preferenceScore, STORE_PENALTY_CENTS, DUP_KEYWORD_PENALTY } from "@/lib/bundle-engine";
import type { MenuItem, Constraints } from "@/lib/types";

const base: Constraints = { budget: 25, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null };
const need: Composition = { main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 };

function item(over: Partial<MenuItem> & { id: string; name: string; price: number | null }): MenuItem {
  return {
    canteen: "本部南区",
    location: "食堂1楼 · 测试店",
    spice: null,
    ingredients: [],
    ingredients_verified: false,
    source_id: "t",
    source_label: "测试",
    verified_at: "2026-10-29T00:00:00.000Z",
    category: "main",
    ...over,
  } as MenuItem;
}

describe("套餐组成识别", () => {
  it("从名字里数出套餐自带几格", () => {
    expect(inferComboParts("套餐5：劲脆鸡腿堡+薯条+可乐")).toEqual({ main: 1, snack: 1, drink: 1 });
    expect(inferComboParts("双人餐：香辣鸡腿堡+可乐")).toEqual({ main: 1, drink: 1 });
    // 识别不出的片段不计数（保守：宁可少算，也不把"一份菜+米饭"冒充成整餐）
    expect(inferComboParts("番茄牛肉焖土豆+米饭")).toEqual({ main: 1 });
  });

  it("未标 meal_kind 时按单品处理（不凭空当套餐）", () => {
    expect(partsOf({ name: "套餐5：汉堡+薯条+可乐" })).toEqual({});
    expect(partsOf({ name: "套餐5：汉堡+薯条+可乐", meal_kind: "combo" })).toEqual({});
    expect(partsOf({ name: "x", meal_kind: "combo", combo_verified: true, combo_parts: { main: 1 } })).toEqual({ main: 1 });
  });

  it("漏格判定：可超不可缺", () => {
    expect(missingParts({ main: 1, snack: 1, drink: 1 }, need)).toEqual([]);
    expect(missingParts({ main: 1, snack: 1 }, need)).toEqual(["drink"]);
    expect(missingParts({ main: 2, snack: 3, drink: 1 }, need)).toEqual([]);
  });
});

describe("同店套餐优先", () => {
  const combo = item({
    id: "combo1", name: "套餐5：劲脆鸡腿堡+薯条+可乐", price: 13,
    meal_kind: "combo", combo_verified: true, combo_parts: { main: 1, snack: 1, drink: 1 },
    category: "main", location: "食堂1楼 · 卡士多汉堡",
  });
  const shopB = [
    item({ id: "b-main", name: "炒饭", price: 10, category: "main", location: "食堂2楼 · 哈喽炒饭" }),
    item({ id: "b-snack", name: "热狗串", price: 4, category: "snack", location: "食堂2楼 · 哈喽炒饭" }),
    item({ id: "b-drink", name: "可乐", price: 3, category: "drink", location: "食堂2楼 · 哈喽炒饭" }),
  ];

  it("单 SKU 套餐能覆盖需求时，直接出同店候选", () => {
    const menu = [combo, ...shopB];
    const r = sameStoreCandidates(menu, base, need, "live");
    expect(r.kind).toBe("same-store");
    expect(r.candidates.length).toBeGreaterThan(0);
    const hit = r.candidates.find((c) => c.items.some((i) => i.dish.id === "combo1"));
    expect(hit?.totalCents).toBe(1300);
    expect(hit?.items.length).toBe(1);
  });

  it("同店凑不齐三格时，同店候选为空而不是硬凑", () => {
    const menu = [item({ id: "only-main", name: "炒饭", price: 10, category: "main" })];
    expect(sameStoreCandidates(menu, base, need, "live").candidates.length).toBe(0);
  });

  it("planBundles 优先同店：先给同店方案，不足 3 个才用跨店补位", () => {
    // 同店只有 2 个（卡士多套餐 + 哈喽炒饭三件），第 3 位才允许跨店
    const menu = [combo, ...shopB];
    const r = planBundles(menu, base, need, "live");
    expect(r.kind).toBe("same-store");
    expect(r.candidates.length).toBe(3);
    const firstTwo = r.candidates.slice(0, 2);
    for (const c of firstTwo) {
      expect(new Set(c.items.map((i) => i.dish.location)).size).toBe(1);
    }
    expect(r.candidates.some((c) => c.items.some((i) => i.dish.id === "combo1"))).toBe(true);
    // 补位项必须明确标成跨店，UI 才能如实说明「要跑几家」
    expect(r.candidates[2].kind).toBe("cross-store");
  });

  it("同店够 3 个时，不掺跨店", () => {
    const shops = ["A店", "B店", "C店"].flatMap((loc, n) => [
      item({ id: "m" + n, name: "炒饭" + n, price: 10, category: "main", location: loc }),
      item({ id: "s" + n, name: "鸡块" + n, price: 5, category: "snack", location: loc }),
      item({ id: "d" + n, name: "可乐" + n, price: 3, category: "drink", location: loc }),
    ]);
    const r = planBundles(shops, base, need, "live");
    // 候选池会多留几个给备选用，但前三名必须全是同店
    expect(r.candidates.length).toBeGreaterThanOrEqual(3);
    expect(r.candidates.slice(0, 3).every((c) => c.kind === "same-store")).toBe(true);
  });

  it("没有同店方案时才退回跨店", () => {
    const menu = [
      item({ id: "m", name: "炒饭", price: 10, category: "main", location: "A店" }),
      item({ id: "s", name: "鸡块", price: 6, category: "snack", location: "B店" }),
      item({ id: "d", name: "可乐", price: 3, category: "drink", location: "C店" }),
    ];
    const r = planBundles(menu, base, need, "live");
    expect(r.kind).toBe("cross-store");
    expect(r.candidates[0].items.length).toBe(3);
  });

  it("多跑一家店的成本会折算进排序：贵 1 元但少跑两家，排在前面", () => {
    const one = { items: [{ dish: { location: "A店", name: "牛堡" } }], totalCents: 1200 };
    const three = {
      items: [
        { dish: { location: "A店", name: "饭" } },
        { dish: { location: "B店", name: "串" } },
        { dish: { location: "C店", name: "水" } },
      ],
      totalCents: 1100,
    };
    expect(preferenceScore(one as any)).toBeLessThan(preferenceScore(three as any));
    expect(preferenceScore(one as any) + 0).toBe(1200);
    expect(preferenceScore(three as any)).toBe(1100 + 2 * STORE_PENALTY_CENTS);
  });

  it("同类食物出现两次会被罚（避免一顿两个汉堡），命中一次有小奖励", () => {
    const two = {
      items: [{ dish: { location: "A店", name: "特色牛堡" } }, { dish: { location: "A店", name: "香辣鸡腿堡" } }],
      totalCents: 2000,
    };
    const one = {
      items: [{ dish: { location: "A店", name: "特色牛堡" } }, { dish: { location: "A店", name: "薯条" } }],
      totalCents: 2000,
    };
    expect(preferenceScore(two as any, ["汉堡"])).toBe(2000 + DUP_KEYWORD_PENALTY - 150);
    expect(preferenceScore(one as any, ["汉堡"])).toBe(2000 - 150);
  });

  it("加料/小料这类 SKU 不参与拼装", () => {
    const menu = [
      item({ id: "junk", name: "【加料】生菜", price: 1, category: "snack", location: "B店" }),
      item({ id: "m", name: "炒饭", price: 10, category: "main", location: "A店" }),
      item({ id: "d", name: "可乐", price: 3, category: "drink", location: "C店" }),
    ];
    const r = bundleCandidates(menu, base, need, "live");
    expect(r.candidates.length).toBe(0);
  });
});
