import { describe, expect, it } from "vitest";
import { detectMealIntent, parseComposition } from "@/lib/intent";
import { runRecommendation } from "@/lib/recommendation";
import { defaultConstraints } from "@/lib/types";
import { defaultComposition } from "@/lib/meal-types";

describe("一句话里的餐型意图", () => {
  it("数得出「一份主食一份配菜一份饮料」", () => {
    expect(parseComposition("25元，快餐类，要汉堡，一份主食一份配菜一份饮料")).toEqual({
      main: 1, snack: 1, drink: 1, soup: 0, dessert: 0,
    });
    expect(parseComposition("一份主食两份配菜，加一杯饮料")).toEqual({
      main: 1, snack: 2, drink: 1, soup: 0, dessert: 0,
    });
  });

  it("只有一句普通点单不算套餐意图", () => {
    expect(parseComposition("20元以内，想吃米饭")).toBeNull();
    expect(detectMealIntent("20元以内，想吃米饭").bundle).toBe(false);
    expect(detectMealIntent("不想吃面").bundle).toBe(false);
    expect(detectMealIntent("预算15元").bundle).toBe(false);
  });

  it("提到套餐/搭配就按套餐走", () => {
    expect(detectMealIntent("帮我搭个25以内的套餐").bundle).toBe(true);
    expect(detectMealIntent("三件套，要汉堡").bundle).toBe(true);
    expect(detectMealIntent("帮我搭配一下20元").bundle).toBe(true);
  });

  it("前端传 single 时，服务端也会按文本切到套餐分支", async () => {
    const out = await runRecommendation({
      mode: "demo",
      message: "25元，快餐类，要汉堡，一份主食一份配菜一份饮料",
      constraints: { ...defaultConstraints, budget: 25 },
      recommendationType: "single",
      composition: defaultComposition,
      seenIds: [],
      seenBundleIds: [],
      refresh: false,
    });
    expect(out.recommendationType).toBe("bundle");
    expect(out.composition).toEqual({ main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 });
    expect(out.items).toEqual([]); // 不再按单品返回
  });

  it("普通点单仍然是单品", async () => {
    const out = await runRecommendation({
      mode: "demo",
      message: "20元以内，想吃米饭",
      constraints: { ...defaultConstraints, budget: 20 },
      recommendationType: "single",
      composition: defaultComposition,
      seenIds: [],
      seenBundleIds: [],
      refresh: false,
    });
    expect(out.recommendationType).toBe("single");
  });

  it("要求两格以上才算整套，单个「一份饭」不算", () => {
    expect(detectMealIntent("来一份饭").bundle).toBe(false);
    expect(detectMealIntent("一份主食一份饮料").bundle).toBe(true);
    expect(detectMealIntent("一份主食一份饮料").composition).toEqual({
      main: 1, snack: 0, drink: 1, soup: 0, dessert: 0,
    });
  });
});
