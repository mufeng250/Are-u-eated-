import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { withSpiceEvidence } from "@/lib/spice";
import { getDishFromCatalog, listCanteensFromCatalog, listTagsFromCatalog, McpToolError, searchDishesFromCatalog, type McpCatalog } from "@/lib/mcp/service";
import { getDishInput, listCanteensInput, listTagsInput, searchDishesInput } from "@/lib/mcp/contract";
import { testMenu } from "./agent-fixtures";

function catalog(): McpCatalog {
  const menu = testMenu().map(withSpiceEvidence);
  return { mode: "live", menu, cards: buildEvidenceCards(menu, { mode: "live" }) };
}

describe("MCP read-only service adapter (shared menu/evidence core)", () => {
  it("input contracts apply safe defaults and enforce bounds", () => {
    expect(z.object(listCanteensInput).parse({})).toEqual({ mode: "live" });
    expect(z.object(listTagsInput).parse({})).toEqual({ mode: "live" });
    expect(z.object(searchDishesInput).parse({})).toMatchObject({ mode: "live", tags: [], excludeTags: [], limit: 5 });
    expect(() => z.object(searchDishesInput).parse({ limit: 13 })).toThrow();
    expect(() => z.object(searchDishesInput).parse({ tags: ["x"] , limit: 0 })).toThrow();
    expect(() => z.object(getDishInput).parse({ dishId: "" })).toThrow();
  });

  it("list_canteens counts the real test menu by canteen without writing anything", () => {
    const c = catalog();
    const before = JSON.stringify(c.menu);
    const out = listCanteensFromCatalog(c);
    expect(out.mode).toBe("live");
    expect(out.totalDishes).toBe(c.menu.length);
    expect(out.canteens.reduce((sum, row) => sum + row.dishCount, 0)).toBe(c.menu.length);
    expect(out.canteens.find((row) => row.name === "一食堂")?.dishCount).toBeGreaterThan(0);
    expect(out.notice).toContain("只读");
    expect(JSON.stringify(c.menu)).toBe(before);
  });

  it("list_tags exposes vocabulary ids and optional kind filter", () => {
    const c = catalog();
    const all = listTagsFromCatalog(c);
    expect(all.totalEligible).toBe(c.cards.length);
    expect(all.totalTags).toBe(all.tags.length);
    expect(all.tags.some((row) => row.id === "category:main")).toBe(true);
    const spice = listTagsFromCatalog(c, "spice");
    expect(spice.totalTags).toBeGreaterThan(0);
    expect(spice.tags.every((row) => row.kind === "spice" && row.id.startsWith("spice:"))).toBe(true);
  });

  it("search_dishes uses existing BM25/tag semantics and returns compact evidence plus structured scores", () => {
    const c = catalog();
    const byText = searchDishesFromCatalog(c, { query: "香辣鸡肉饭", limit: 3 });
    expect(byText.mode).toBe("live");
    expect(byText.returned).toBeGreaterThan(0);
    expect(byText.items[0].dish.name).toContain("香辣鸡肉饭");
    expect(byText.items[0].matchedTerms.length).toBeGreaterThan(0);
    expect(byText.totalEligible).toBe(c.cards.length);

    const byTag = searchDishesFromCatalog(c, { tags: ["spice:none"], excludeTags: ["category:drink"], limit: 12 });
    expect(byTag.items.length).toBeGreaterThan(0);
    for (const row of byTag.items) {
      expect(row.dish.tags.some((tag) => tag.id === "spice:none")).toBe(true);
      expect(row.dish.tags.some((tag) => tag.id === "category:drink")).toBe(false);
      expect(row.dish).not.toHaveProperty("searchText");
    }
    expect(() => searchDishesFromCatalog(c, { tags: ["no-such-tag"], limit: 3 })).toThrow(McpToolError);
    expect(() => searchDishesFromCatalog(c, { tags: ["no-such-tag"], limit: 3 })).toThrow("未知标签");
    const missing = searchDishesFromCatalog(c, { tags: ["category:dessert"], excludeTags: ["category:dessert"], limit: 3 });
    expect(missing.items).toEqual([]);
    expect(missing.note).toContain("没有同时命中");
  });

  it("get_dish returns full evidence/provenance for a real id and honest error for unknown id", () => {
    const c = catalog();
    const out = getDishFromCatalog(c, "d-rice-spicy");
    expect(out.mode).toBe("live");
    expect(out.dish).toMatchObject({ dishId: "d-rice-spicy", name: "香辣鸡肉饭", canteen: "一食堂", categoryLabel: "主食" });
    expect(out.dish.provenance.sourceLabel).toBe("测试菜单");
    expect(out.dish.tags.length).toBeGreaterThan(0);
    expect(Array.isArray(out.dish.warnings)).toBe(true);
    expect(typeof out.dish.text).toBe("string");
    expect(out.dish).not.toHaveProperty("searchText");
    expect(() => getDishFromCatalog(c, "made-up-dish")).toThrow(McpToolError);
    expect(() => getDishFromCatalog(c, "made-up-dish")).toThrow("没有 dishId");
  });
});
