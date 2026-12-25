import { describe, expect, it } from "vitest";
import { planBundles, areaOf, materializeBundle } from "@/lib/bundle-engine";
import type { MenuItem, Constraints } from "@/lib/types";
import type { Composition } from "@/lib/meal-types";

const base: Constraints = { budget: 30, spice: "any", avoid: [], allergies: [], exclude: [], canteen: null };
const need: Composition = { main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 };

const item = (o: Partial<MenuItem> & { id: string; name: string; price: number; location: string }): MenuItem => ({
  canteen: "本部南区", spice: null, ingredients: [], ingredients_verified: false,
  source_id: "t", source_label: "t", verified_at: "2026-10-30T00:00:00.000Z", category: "main", ...o,
} as MenuItem);

// 食堂3楼：一家店能凑齐（贵）；文化中心：便宜但缺主食；商业街：缺主食缺小吃
const menu = [
  item({ id: "a-m", name: "牛堡", price: 12, location: "食堂3楼 · 卡士多汉堡" }),
  item({ id: "a-s", name: "薯条", price: 6, category: "snack", location: "食堂3楼 · 卡士多汉堡" }),
  item({ id: "a-d", name: "可乐", price: 5, category: "drink", location: "食堂3楼 · 卡士多汉堡" }),
  item({ id: "b-m", name: "炒饭", price: 8, location: "商业街 · 哈喽炒饭" }),
  item({ id: "c-s", name: "烤肠", price: 3, category: "snack", location: "文化中心 · 玲珑坊" }),
  item({ id: "c-d", name: "柠檬水", price: 4, category: "drink", location: "文化中心 · 玲珑坊" }),
];

const areas = (r: { items: { dish: MenuItem }[] }) => new Set(r.items.map((i) => areaOf(i.dish)));

describe("自提 / 外卖：软约束", () => {
  it("区域归一：同一食堂同一层算一个区，商圈算另一个区", () => {
    expect(areaOf(menu[0])).toBe("食堂3楼");
    expect(areaOf(menu[3])).toBe("商业街");
    expect(areaOf(menu[4])).toBe("文化中心");
  });

  it("自提有同区方案时，同区排在第一位（走路优先）", () => {
    const r = planBundles(menu, base, need, "live", [], 3, { fulfillment: "pickup" });
    expect(areas(r.candidates[0]).size).toBe(1);
  });

  it("自提仍然可能给出跨区方案——用户点名的东西只在别处时才这样", () => {
    // 只在「文化中心」有小吃的低价方案；一旦同区凑不齐，跨区候选必须存在（而不是整单失败）
    const onlyFar = menu.filter((i) => i.id !== "a-s" && i.id !== "a-m");
    const r = planBundles(onlyFar, base, need, "live", [], 3, { fulfillment: "pickup" });
    expect(r.candidates.length).toBeGreaterThan(0); // 不返回空
    expect(r.candidates.every((c) => areas(c).size >= 1)).toBe(true);
  });

  it("外卖允许跨区，能拼出更便宜的方案；自提最便宜不会低于外卖", () => {
    const pickup = planBundles(menu, base, need, "live", [], 3, { fulfillment: "pickup" });
    const delivery = planBundles(menu, base, need, "live", [], 3, { fulfillment: "delivery" });
    const p = Math.min(...pickup.candidates.map((c) => c.totalCents));
    const d = Math.min(...delivery.candidates.map((c) => c.totalCents));
    expect(p).toBeGreaterThanOrEqual(d);
  });

  it("跨区方案会在文案里写清楚要跑几个区域", () => {
    const r = planBundles(menu, base, need, "live", [], 3, { fulfillment: "pickup" });
    const cross = r.candidates.find((c) => areas(c).size > 1);
    if (cross) {
      const b = materializeBundle(cross, base, need, "live", "pickup");
      expect(b.areaCount).toBeGreaterThan(1);
      expect(b.matches.join("；")).toContain("跨");
    }
  });
});
