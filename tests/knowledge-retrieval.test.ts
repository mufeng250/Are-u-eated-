import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { getVocabulary, searchCards, tokenize } from "@/lib/knowledge/retrieval";
import { buildAgentToolContext, runAgentTool } from "@/lib/agent/tools";
import { defaultConstraints } from "@/lib/types";
import { testMenu } from "./agent-fixtures";

const menu = testMenu();
const cards = buildEvidenceCards(menu, { mode: "live" });

describe("M1 hybrid retrieval over evidence cards", () => {
  it("tokenizes Chinese with bigrams + protected unigrams and keeps food characters", () => {
    const tokens = tokenize("想吃热乎的面饭汤");
    expect(tokens).toContain("热乎");
    expect(tokens).toContain("面");
    expect(tokens).toContain("饭");
    expect(tokens).toContain("汤");
  });

  it("narrows by structured tag ids with AND semantics", () => {
    const mains = searchCards(cards, { tags: ["category:main"] });
    expect(mains.items.length).toBeGreaterThan(0);
    expect(mains.items.every((row) => row.card.tags.some((tag) => tag.id === "category:main"))).toBe(true);
    const both = searchCards(cards, { tags: ["category:main", "subcategory:米饭餐"] });
    expect(both.items.map((row) => row.card.dishId)).toEqual(expect.arrayContaining(["d-rice-spicy", "d-rice-egg", "d-pepper"]));
    const noDrinkMain = searchCards(cards, { tags: ["category:drink", "category:main"] });
    expect(noDrinkMain.items).toHaveLength(0);
    expect(noDrinkMain.note).toContain("没有同时命中");
  });

  it("supports excludeTags and limit", () => {
    const one = searchCards(cards, { tags: ["category:main"], limit: 1 });
    expect(one.items).toHaveLength(1);
    const noHot = searchCards(cards, { tags: ["category:main"], excludeTags: ["spice:hot"] });
    expect(noHot.items.some((row) => row.card.dishId === "d-rice-spicy")).toBe(false);
  });

  it("rejects invented tag ids instead of silently ignoring them", () => {
    expect(() => searchCards(cards, { tags: ["category:米其林"] })).toThrowError(AppError);
    try {
      searchCards(cards, { tags: ["flavor:magic"] });
    } catch (error) {
      expect((error as AppError).message).toContain("未知标签");
      expect((error as AppError).message).toContain("list_tags");
    }
  });

  it("soft keyword 甜的 recalls sweet drinks/dessert through expansion, not facts", () => {
    const result = searchCards(cards, { keywords: ["想喝点甜的"], limit: 5 });
    const ids = result.items.map((row) => row.card.dishId);
    expect(ids).toEqual(expect.arrayContaining(["d-milktea"]));
    expect(ids.some((id) => ["d-tea", "d-milktea", "d-mango"].includes(id))).toBe(true);
    expect(ids[0]).not.toBe("d-rice-spicy");
    expect(result.items[0].score).toBeGreaterThan(0);
    expect(result.items[0].matchedTerms.length).toBeGreaterThan(0);
  });

  it("soft keyword 热乎 prefers soup / warm categories, 顶饱 prefers staple foods", () => {
    const warm = searchCards(cards, { keywords: ["想吃点热乎的"], limit: 6 });
    expect(warm.items.map((row) => row.card.dishId)).toContain("d-soup");
    const full = searchCards(cards, { keywords: ["想吃得顶饱"], limit: 6 });
    expect(full.items.some((row) => ["d-rice-spicy", "d-rice-egg", "d-pepper"].includes(row.card.dishId))).toBe(true);
    expect(full.items.map((row) => row.card.dishId)).not.toContain("d-tea");
  });

  it("returns no result honestly when keywords do not match anything", () => {
    const none = searchCards(cards, { keywords: ["量子力学"], limit: 5 });
    expect(none.items).toHaveLength(0);
    expect(none.totalMatched).toBe(0);
    expect(none.note).toContain("如实说明凑不齐");
  });

  it("builds a vocabulary from real tags with counts and no invented options", () => {
    const vocab = getVocabulary(cards);
    const main = vocab.find((entry) => entry.id === "category:main");
    expect(main?.count).toBeGreaterThanOrEqual(3);
    expect(vocab.some((entry) => entry.id === "category:unknown")).toBe(false);
    expect(vocab.every((entry) => entry.id.includes(":"))).toBe(true);
  });

  it("Agent retrieval gets a structurally usable pool, not a pre-filtered 'compliant' pool; AI owns budget/spice/allergy judgment", () => {
    const c = { ...defaultConstraints, budget: 7, spice: "none" as const };
    const ctx = buildAgentToolContext(menu, cards, c, "single");
    const ids = ctx.eligibleCards.map((card) => card.dishId);
    expect(ids).toContain("d-tea");
    expect(ids).toContain("d-soup");
    expect(ids).toContain("d-rice-egg"); // over budget/unknown spice stays visible so AI can decide or compromise
    expect(ids).toContain("d-snack"); // price 10 > budget 7 is still in the pool
    expect(ids).not.toContain("d-option"); // functional option never eligible
    expect(ids).not.toContain("d-combo-bad"); // unverified combo still excluded structurally
  });

  it("bundle tool pool only exposes verified categories/combos and known-priced dishes", () => {
    const c = { ...defaultConstraints, budget: 25 };
    const ctx = buildAgentToolContext(menu, cards, c, "bundle");
    const ids = ctx.eligibleCards.map((card) => card.dishId);
    expect(ids).toContain("d-rice-egg");
    expect(ids).toContain("d-tea");
    expect(ids).toContain("d-combo");
    expect(ids).not.toContain("d-unknown"); // category not verified
    expect(ids).not.toContain("d-combo-bad"); // combo parts not verified
  });

  it("tools return structured observations and friendly errors", () => {
    const c = { ...defaultConstraints, budget: 25 };
    const ctx = buildAgentToolContext(menu, cards, c, "bundle");
    const tags = runAgentTool("list_tags", { kind: "category" }, ctx);
    expect(tags.ok).toBe(true);
    expect((tags.observation as { tags: { id: string }[] }).tags.map((t) => t.id)).toContain("category:drink");

    const found = runAgentTool("search_menu", { tags: ["category:main"], keywords: ["饭"], limit: 3 }, ctx);
    expect(found.ok).toBe(true);
    const obs = found.observation as { items: { dishId: string; tags: { id: string }[] }[] };
    expect(obs.items.length).toBeLessThanOrEqual(3);
    expect(obs.items.every((item) => item.tags.some((tag) => tag.id === "category:main"))).toBe(true);

    const detail = runAgentTool("get_dish", { dishId: "d-rice-egg" }, ctx);
    expect(detail.ok).toBe(true);
    expect((detail.observation as { card: { text: string } }).card.text).toContain("超值自选盖浇饭");

    const missing = runAgentTool("get_dish", { dishId: "not-a-dish" }, ctx);
    expect(missing.ok).toBe(false);
    expect(JSON.stringify(missing.observation)).toContain("不能编造");

    const badArgs = runAgentTool("search_menu", { limit: 999 }, ctx);
    expect(badArgs.ok).toBe(false);
    expect(badArgs.summary).toContain("参数格式有误");

    const badTag = runAgentTool("search_menu", { tags: ["spicy:heaven"] }, ctx);
    expect(badTag.ok).toBe(false);
    expect(JSON.stringify(badTag.observation)).toContain("未知标签");
  });
});
