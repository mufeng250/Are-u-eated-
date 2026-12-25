import { describe, expect, it } from "vitest";
import { buildDishCard, buildEvidenceCards } from "@/lib/knowledge/cards";
import { buildKnowledgeTags, buildWarnings, formatYuan, priceBandFor, spiceSourceOf } from "@/lib/knowledge/tags";
import { emptyFeedback, type FeedbackSummary } from "@/lib/feedback-types";
import { dish, testMenu } from "./agent-fixtures";

describe("M1 knowledge tags and evidence cards", () => {
  const menu = testMenu();
  const cards = buildEvidenceCards(menu, { mode: "live" });
  const byId = (id: string) => cards.find((card) => card.dishId === id)!;

  it("derives factual tags only from verified menu fields + explicit name wording", () => {
    const rice = byId("d-rice-spicy");
    expect(rice.spiceLevel).toBe("hot");
    expect(rice.spiceSource).toBe("name");
    expect(rice.spiceLabel).toBe("辣味");
    expect(rice.tags.map((tag) => tag.id)).toEqual(
      expect.arrayContaining(["category:main", "subcategory:米饭餐", "price:15_20", "spice:hot", "ingredient:鸡肉", "ingredient:米饭"]),
    );
    expect(rice.tags.find((tag) => tag.id === "spice:hot")?.evidence).toContain("菜名");
    expect(rice.tags.find((tag) => tag.id === "spice:hot")?.subjective).toBe(false);
    expect(rice.text).toContain("香辣鸡肉饭");
    expect(rice.text).toContain("已人工核实");
    expect(rice.text).toContain("不等同过敏原检测");
  });

  it("uses provisional name-only spice judgement and leaves variable combo names unknown", () => {
    const pepper = byId("d-pepper");
    expect(pepper.spiceLevel).toBe("mild");
    expect(pepper.spiceSource).toBe("name");
    const spicyTag = pepper.tags.find((tag) => tag.id === "spice:mild");
    expect(spicyTag?.provisional).toBe(true);
    expect(spicyTag?.evidence).toContain("菜名初标（待人工审查）");
    expect(spicyTag?.evidence).not.toContain("菜单字段明确标注");
    // Generic self-select combos have no single dish identity, so they stay unknown rather than guessed.
    const unclear = buildDishCard(dish({ id: "d-unclear", name: "超值自选四件套", category: "main", category_verified: true }), { mode: "live" });
    expect(unclear.spiceLevel).toBeNull();
    expect(unclear.tags.some((tag) => tag.kind === "spice")).toBe(false);
    expect(unclear.warnings.join("；")).toContain("辣度未标注");
    expect(unclear.warnings.join("；")).toContain("不等于不辣");
  });

  it("keeps unknown category/price/ingredients as unknown; name-only default none is only a provisional spice tag", () => {
    const unknown = byId("d-unknown");
    expect(unknown.category).toBe("unknown");
    expect(unknown.categoryVerified).toBe(false);
    expect(unknown.priceCents).toBeNull();
    expect(unknown.priceLabel).toBe("价格待核实");
    const spiceTags = unknown.tags.filter((tag) => tag.kind === "spice");
    expect(spiceTags.map((tag) => tag.id)).toEqual(["spice:none"]);
    expect(spiceTags[0].provisional).toBe(true);
    expect(unknown.tags.some((tag) => tag.kind === "category" || tag.kind === "ingredient" || tag.kind === "taste")).toBe(false);
    const warnings = unknown.warnings.join("；");
    expect(warnings).toContain("用途分类尚未人工核实");
    expect(warnings).toContain("价格待核实");
    expect(warnings).toContain("配料未核实");
    expect(unknown.spiceSource).toBe("name");
  });

  it("does not create ingredient tags when ingredients are unverified even if names were filled", () => {
    const raw = dish({ id: "x", name: "未核实配料菜", ingredients: ["花生", "虾"], ingredients_verified: false });
    const card = buildDishCard(raw, { mode: "live" });
    expect(card.ingredientsVerified).toBe(false);
    expect(card.ingredients).toEqual([]);
    expect(card.tags.some((tag) => tag.kind === "ingredient")).toBe(false);
    expect(card.warnings.join("；")).toContain("配料未核实");
    expect(card.text).toContain("不能保证过敏或忌口安全");
  });

  it("marks moderated user taste feedback as subjective and never as a factual tag", () => {
    const feedback: FeedbackSummary = { ...emptyFeedback(true), likes: 3, dislikes: 1, topTags: [{ id: "t1", label: "偏油", count: 4 }] };
    const card = buildDishCard(menu.find((item) => item.id === "d-snack")!, { mode: "live", feedbackByDish: { "d-snack": feedback } });
    const taste = card.tags.find((tag) => tag.id === "taste:偏油");
    expect(taste).toBeDefined();
    expect(taste?.subjective).toBe(true);
    expect(taste?.evidence).toContain("主观");
    expect(card.text).toContain("用户口碑（主观");
    // A subjective taste label is not turned into a hard spice/allergy fact.
    expect(card.tags.some((tag) => tag.id === "spice:hot" || tag.id === "spice:mild")).toBe(false);
  });

  it("handles verified combos and flags unverified combos", () => {
    const combo = byId("d-combo");
    expect(combo.comboVerified).toBe(true);
    expect(combo.comboParts).toEqual({ main: 1, drink: 1 });
    const bad = byId("d-combo-bad");
    expect(bad.comboVerified).toBe(false);
    expect(bad.warnings.join("；")).toContain("组成未核实");
    expect(buildWarnings(menu.find((d) => d.id === "d-option")!).join("；")).toContain("加料或附加选项");
  });

  it("derives price bands and human-readable yuan", () => {
    expect(priceBandFor(650).id).toBe("price:le10");
    expect(priceBandFor(1000).id).toBe("price:le10");
    expect(priceBandFor(1001).id).toBe("price:10_15");
    expect(priceBandFor(1500).id).toBe("price:10_15");
    expect(priceBandFor(1550).id).toBe("price:15_20");
    expect(priceBandFor(2001).id).toBe("price:20_30");
    expect(priceBandFor(3001).id).toBe("price:gt30");
    expect(formatYuan(1550)).toBe("¥15.5");
    expect(formatYuan(1200)).toBe("¥12");
  });

  it("records where spice evidence came from and preserves demo/live mode", () => {
    expect(spiceSourceOf(menu.find((d) => d.id === "d-rice-spicy")!)).toBe("name");
    expect(spiceSourceOf(menu.find((d) => d.id === "d-rice-egg")!)).toBeNull();
    const explicit = dish({ id: "x", name: "某菜", spice: "mild" });
    expect(spiceSourceOf(explicit)).toBe("declared");
    expect(buildKnowledgeTags(explicit).some((tag) => tag.id === "spice:mild" && tag.source === "menu_verified")).toBe(true);
    const demo = buildEvidenceCards([dish({ id: "demo-1", name: "示例菜", dataset: "demo" })], { mode: "demo" })[0];
    expect(demo.mode).toBe("demo");
    expect(demo.dishId).toBe("demo-1");
  });
});
