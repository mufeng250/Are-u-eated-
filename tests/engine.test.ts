import { describe, it, expect } from "vitest";
import {
  filterMenu,
  parseLocal,
  mergeExtracted,
  selectRanked,
  evidence,
} from "../lib/engine";
import { demoMenu } from "../lib/demo";
import { effectiveSpice } from "../lib/spice";
import {
  defaultConstraints,
  menuInputSchema,
  recommendRequestSchema,
} from "../lib/types";
const base = () => structuredClone(defaultConstraints);
describe("真实菜单约束", () => {
  it("有预算时排除价格缺失、超预算的菜", () => {
    const result = filterMenu(demoMenu, { ...base(), budget: 13 });
    expect(result.map((x) => x.id)).toEqual([
      "demo-1",
      "demo-4",
      "demo-5",
      "demo-9",
    ]);
  });
  it("只保留有明确/菜名初标不辣证据的菜，不把未知或辣味当不辣", () => {
    expect(
      filterMenu(demoMenu, { ...base(), spice: "none" }).every(
        (x) => effectiveSpice(x) === "none",
      ),
    ).toBe(true);
    expect(filterMenu(demoMenu, { ...base(), spice: "none" }).some((x) => effectiveSpice(x) === "hot")).toBe(false);
  });
  it("忌口与食堂同时生效", () => {
    const result = filterMenu(demoMenu, {
      ...base(),
      canteen: "示例二食堂",
      avoid: ["猪肉"],
    });
    expect(result.length).toBeGreaterThan(0);
    expect(
      result.every(
        (x) => x.canteen === "示例二食堂" && !x.ingredients.includes("猪肉"),
      ),
    ).toBe(true);
  });
  it("过敏限制排除未核实食材，识别常见食材别名", () => {
    const items = [
      {
        ...demoMenu[0],
        id: "oil",
        ingredients: ["花生油"],
        ingredients_verified: true,
      },
      {
        ...demoMenu[0],
        id: "unknown",
        ingredients: [],
        ingredients_verified: false,
      },
      demoMenu[1],
    ];
    expect(
      filterMenu(items, { ...base(), allergies: ["花生"] }).map((x) => x.id),
    ).toEqual(["demo-2"]);
  });
  it("换一批排除所有已看过的菜，穷尽时不重复补齐", () => {
    expect(
      filterMenu(
        demoMenu,
        base(),
        demoMenu.map((x) => x.id),
      ),
    ).toHaveLength(0);
  });
  it("不想吃面保留预算、忌口，降低预算连续生效", () => {
    const first = parseLocal("预算20元，不吃香菜，清淡一点", base());
    const next = parseLocal("便宜一点，不想吃面", first);
    expect(next.budget).toBe(16);
    expect(next.avoid).toEqual(["香菜"]);
    expect(next.spice).toBe("none");
    expect(filterMenu(demoMenu, next).some((x) => x.name.includes("面"))).toBe(
      false,
    );
  });
  it("没有预算不自行猜测预算", () => {
    expect(parseLocal("帮我决定", base()).budget).toBeNull();
  });
  it("提取数值、过敏和口味", () => {
    const c = parseLocal("预算18.5元，鸡蛋过敏，想吃辣的", base());
    expect(c.budget).toBe(18.5);
    expect(c.allergies).toContain("鸡蛋");
    expect(c.spice).toBe("hot");
  });
  it("模型不能放宽明确筛选条件", () => {
    const result = mergeExtracted(
      { ...base(), budget: 15, spice: "none", allergies: ["花生"] },
      { budget: 30, spice: "hot", allergies: [] },
    );
    expect(result.budget).toBe(15);
    expect(result.spice).toBe("none");
    expect(result.allergies).toEqual(["花生"]);
  });
  it("模型伪造ID和重复项不会进入结果", () => {
    expect(
      selectRanked(demoMenu, ["fake", "demo-2", "demo-2", "demo-1"]).map(
        (x) => x.id,
      ),
    ).toEqual(["demo-2", "demo-1"]);
    expect(selectRanked(demoMenu, ["fake"])).toEqual([]);
  });
  it("价格和位置始终取自数据，推荐理由取自可核对条件", () => {
    const item = evidence(demoMenu[0], { ...base(), budget: 15 });
    expect(item.price).toBe(12);
    expect(item.reason).toContain("¥12");
    expect(item.reason).toContain("¥15");
    expect(item.source_label).toContain("演示菜单");
  });
  it("未知价格合法，负数价格和空菜名不合法", () => {
    expect(
      menuInputSchema.safeParse({ ...demoMenu[0], price: null }).success,
    ).toBe(true);
    expect(
      menuInputSchema.safeParse({ ...demoMenu[0], price: -1 }).success,
    ).toBe(false);
    expect(
      menuInputSchema.safeParse({ ...demoMenu[0], name: "" }).success,
    ).toBe(false);
  });
  it("请求拒绝异常预算和无限历史", () => {
    expect(
      recommendRequestSchema.safeParse({
        constraints: { ...base(), budget: -10 },
      }).success,
    ).toBe(false);
    expect(
      recommendRequestSchema.safeParse({
        constraints: base(),
        seenIds: Array(301).fill("demo-1"),
      }).success,
    ).toBe(false);
  });
  it("不能把空食材标成已核实", () => {
    expect(
      menuInputSchema.safeParse({
        ...demoMenu[0],
        ingredients: [],
        ingredients_verified: true,
      }).success,
    ).toBe(false);
  });
});
