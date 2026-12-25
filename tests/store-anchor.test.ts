import { describe, expect, it } from "vitest";
import { detectStore, detectFoodKeywords, matchesFoodKeyword } from "@/lib/intent";
import { anchoredCandidates, planBundles } from "@/lib/bundle-engine";
import type { MenuItem, Constraints } from "@/lib/types";
import type { Composition } from "@/lib/meal-types";

const base: Constraints = { budget: 25, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null };
const need: Composition = { main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 };

function item(over: Partial<MenuItem> & { id: string; name: string; price: number | null }): MenuItem {
  return {
    canteen: "本部南区", location: "食堂1楼 · 测试店", spice: null, ingredients: [],
    ingredients_verified: false, source_id: "t", source_label: "测试",
    verified_at: "2026-10-29T00:00:00.000Z", category: "main", ...over,
  } as MenuItem;
}

describe("指定店铺与品类识别", () => {
  it("从话里认出店名，长名优先", () => {
    expect(detectStore("饮料我一定要蜜雪冰城的饮料", ["蜜雪冰城", "卡士多汉堡"])).toBe("蜜雪冰城");
    expect(detectStore("随便吃点", ["蜜雪冰城"])).toBeNull();
    expect(detectStore("我要卡士多汉堡", ["卡士多汉堡", "卡士多"])).toBe("卡士多汉堡");
  });

  it("「汉堡」能匹配菜单里的「牛堡」「鸡腿堡」", () => {
    expect(matchesFoodKeyword("特色牛堡", ["汉堡"])).toBe(true);
    expect(matchesFoodKeyword("劲脆鸡腿堡+薯条+可乐", ["汉堡"])).toBe(true);
    expect(matchesFoodKeyword("加青菜", ["汉堡"])).toBe(false);
  });

  it("识别出想吃的品类词", () => {
    expect(detectFoodKeywords("25元，要汉堡，一份饮料")).toEqual(["汉堡"]);
    expect(detectFoodKeywords("随便")).toEqual([]);
  });
});

describe("指定店锚点候选", () => {
  const shopA = [
    item({ id: "a-main", name: "特色牛堡", price: 9, location: "食堂3楼 · 卡士多汉堡" }),
    item({ id: "a-snack", name: "薯条", price: 5, category: "snack", location: "食堂3楼 · 卡士多汉堡" }),
  ];
  const shopB = [
    item({ id: "b-main", name: "炒饭", price: 8, category: "main", location: "食堂2楼 · 哈喽炒饭" }),
    item({ id: "b-drink", name: "冰鲜柠檬水", price: 4, category: "drink", location: "商业街 · 蜜雪冰城" }),
  ];

  it("锚点店只卖饮料时，其余格子从别处取，且必须含锚点店的商品", () => {
    const r = anchoredCandidates([...shopA, ...shopB], base, need, "live", "蜜雪冰城", ["汉堡"]);
    expect(r).toBeTruthy();
    expect(r!.candidates.length).toBeGreaterThan(0);
    for (const c of r!.candidates) {
      expect(c.items.some((i) => (i.dish.location ?? "").includes("蜜雪冰城"))).toBe(true);
    }
  });

  it("关键词命中优先：主食先挑「牛堡」而不是更便宜的炒饭", () => {
    const r = anchoredCandidates([...shopA, ...shopB], base, need, "live", "蜜雪冰城", ["汉堡"]);
    const withBurger = r!.candidates.filter((c) => c.items.some((i) => i.dish.name.includes("牛堡")));
    expect(withBurger.length).toBeGreaterThan(0);
    expect(withBurger[0].kind).toBe("cross-store");
  });

  it("planBundles 传了锚点就走锚点分支，不再只给同店方案", () => {
    const r = planBundles([...shopA, ...shopB], base, need, "live", [], 3, { anchorStore: "蜜雪冰城", keywords: ["汉堡"] });
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.every((c) => c.items.some((i) => (i.dish.location ?? "").includes("蜜雪冰城")))).toBe(true);
  });
});
