import { describe, expect, it } from "vitest";
import { groupStores } from "@/lib/stores";
import { filterMenu } from "@/lib/engine";
import { defaultConstraints, type MenuItem } from "@/lib/types";

const item = (o: Partial<MenuItem> & { id: string; name: string }): MenuItem => ({
  canteen: "本部南区", location: "食堂1楼 · 包子叔叔", price: 2, spice: null,
  ingredients: [], ingredients_verified: false, source_id: "t", source_label: "t",
  verified_at: "2026-10-30T00:00:00.000Z", category: "snack", ...o,
} as MenuItem);

const menu = [
  item({ id: "dish", name: "多汁烧麦", price: 6 }),
  item({ id: "opt", name: "【加料】鸡蛋", price: 2, category: "unknown", is_option: true }),
];

describe("功能性选项：店里能选，推荐里不出现", () => {
  it("店家菜单里保留选项（顾客要能点）", () => {
    const shops = groupStores(menu, "live");
    const names = shops.flatMap((s) => s.items.map((i) => i.name));
    expect(names).toContain("多汁烧麦");
    expect(names).toContain("【加料】鸡蛋");
  });

  it("推荐候选里排除选项", () => {
    const kept = filterMenu(menu, { ...defaultConstraints, budget: 50 });
    expect(kept.map((i) => i.name)).toEqual(["多汁烧麦"]);
  });
});
