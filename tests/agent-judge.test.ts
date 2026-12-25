import { describe, expect, it } from "vitest";
import { judgeProposal } from "@/lib/agent/judge";
import type { AgentProposal } from "@/lib/agent/types";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { defaultConstraints, type Constraints } from "@/lib/types";
import { testMenu } from "./agent-fixtures";

const menu = testMenu();
const cards = buildEvidenceCards(menu, { mode: "live" });
const card = (id: string) => cards.find((item) => item.dishId === id)!;

function constraints(overrides: Partial<Constraints> = {}): Constraints {
  return { ...structuredClone(defaultConstraints), budget: 20, ...overrides };
}

function proposal(items: [string, number][], options: { reasons?: AgentProposal["reasons"]; title?: string; summary?: string } = {}): AgentProposal {
  return {
    title: options.title ?? "测试方案",
    summary: options.summary ?? "只用于测试的软性说明。",
    items: items.map(([dishId, quantity]) => ({ dishId, quantity })),
    reasons: options.reasons ?? items.map(([dishId]) => ({ dishId, tagIds: [card(dishId).tags[0].id] })),
  };
}

function judge(p: AgentProposal, options: { type?: "single" | "bundle"; constraints?: Constraints; composition?: { main: number; snack: number; drink: number; soup: number; dessert: number } } = {}) {
  return judgeProposal(p, {
    menu,
    cards,
    mode: "live",
    recommendationType: options.type ?? "single",
    constraints: options.constraints ?? constraints(),
    composition: options.composition ?? { main: 1, snack: 0, drink: 0, soup: 0, dessert: 0 },
  });
}

const codes = (result: ReturnType<typeof judgeProposal>) => result.violations.map((v) => v.code);

describe("M1 deterministic judge — single recommendations", () => {
  it("accepts a real, in-budget dish with a supported citation", () => {
    const verdict = judge(proposal([["d-rice-egg", 1]]));
    expect(verdict.pass).toBe(true);
    expect(verdict.violations).toEqual([]);
    expect(verdict.totalCents).toBe(1200);
    expect(verdict.checks.every((c) => c.pass)).toBe(true);
    expect(verdict.checks.map((c) => c.id)).toEqual(["menu", "price", "constraints", "shape", "evidence"]);
  });

  it("rejects fabricated dish IDs (hallucination cannot pass)", () => {
    const verdict = judge(proposal([["d-made-up", 1]], { reasons: [{ dishId: "d-made-up", tagIds: ["category:main"] }] }));
    expect(verdict.pass).toBe(false);
    expect(codes(verdict)).toContain("UNKNOWN_DISH");
  });

  it("rejects duplicates, wrong single quantity and more than three alternatives", () => {
    expect(codes(judge(proposal([["d-rice-egg", 1], ["d-rice-egg", 1]])))).toContain("DUPLICATE_DISH");
    expect(codes(judge(proposal([["d-rice-egg", 2]])))).toContain("INVALID_QUANTITY");
    const four = judge(proposal([["d-rice-egg", 1], ["d-rice-spicy", 1], ["d-tea", 1], ["d-milktea", 1]], { reasons: [["d-rice-egg", "category:main"], ["d-rice-spicy", "spice:hot"], ["d-tea", "category:drink"], ["d-milktea", "category:drink"]].map(([dishId, tagId]) => ({ dishId, tagIds: [tagId] })) }), { constraints: constraints({ budget: 30 }) });
    expect(codes(four)).toContain("TOO_MANY_ITEMS");
  });

  it("rejects unknown price and over-budget items with actionable messages", () => {
    expect(codes(judge(proposal([["d-unknown", 1]], { reasons: [{ dishId: "d-unknown", tagIds: ["price:le10"] }] })))).toContain("PRICE_UNKNOWN");
    const over = judge(proposal([["d-rice-spicy", 1]], { reasons: [{ dishId: "d-rice-spicy", tagIds: ["category:main"] }] }), { constraints: constraints({ budget: 10 }) });
    expect(over.pass).toBe(false);
    expect(over.violations.find((v) => v.code === "OVER_BUDGET")?.message).toContain("超过预算");
  });

  it("enforces explicit spice requirements and never treats unknown as non-spicy", () => {
    const hot = judge(proposal([["d-rice-spicy", 1]], { reasons: [{ dishId: "d-rice-spicy", tagIds: ["spice:hot"] }] }), { constraints: constraints({ spice: "none", budget: 30 }) });
    expect(codes(hot)).toEqual(expect.arrayContaining(["SPICE_MISMATCH"]));
    const unknown = judge(proposal([["d-rice-egg", 1]], { reasons: [{ dishId: "d-rice-egg", tagIds: ["category:main"] }] }), { constraints: constraints({ spice: "none", budget: 30 }) });
    expect(codes(unknown)).toContain("SPICE_MISMATCH");
    // A verified standalone drink is kept by the existing "none" semantics without claiming it is spicy or safe.
    const drink = judge(proposal([["d-tea", 1]], { reasons: [{ dishId: "d-tea", tagIds: ["category:drink"] }] }), { constraints: constraints({ spice: "none", budget: 30 }) });
    expect(drink.pass).toBe(true);
  });

  it("enforces allergy evidence: verified conflict is rejected, unverified ingredients cannot be cleared", () => {
    const egg = constraints({ allergies: ["鸡蛋"], budget: 30 });
    const conflict = judge(proposal([["d-rice-egg", 1]]), { constraints: egg });
    expect(codes(conflict)).toContain("DIETARY_RESTRICTED");
    const unverified = judge(proposal([["d-snack", 1]]), { constraints: egg });
    expect(codes(unverified)).toContain("INGREDIENTS_UNVERIFIED");
    expect(unverified.violations.find((v) => v.code === "INGREDIENTS_UNVERIFIED")?.message).toContain("配料未核实");
  });

  it("rejects functional options and enforces canteen/store filters", () => {
    const option = judge(proposal([["d-option", 1]], { reasons: [{ dishId: "d-option", tagIds: ["price:le10"] }] }));
    expect(codes(option)).toContain("OPTION_NOT_ALLOWED");
    expect(codes(judge(proposal([["d-rice-egg", 1]]), { constraints: constraints({ canteen: "二食堂" }) }))).toContain("CANTEEN_MISMATCH");
    expect(codes(judge(proposal([["d-tea", 1]], { reasons: [{ dishId: "d-tea", tagIds: ["category:drink"] }] }), { constraints: constraints({ store: "阿婆饭档口" }) }))).toContain("STORE_MISMATCH");
  });

  it("checks citation grounding: missing reasons or invented tags fail", () => {
    const missing = judge(proposal([["d-rice-egg", 1]], { reasons: [] }));
    expect(codes(missing)).toContain("REASON_MISSING");
    const unsupported = judge(proposal([["d-rice-egg", 1]], { reasons: [{ dishId: "d-rice-egg", tagIds: ["spice:none"] }] }));
    expect(codes(unsupported)).toContain("UNSUPPORTED_CITATION");
    expect(unsupported.violations.find((v) => v.code === "UNSUPPORTED_CITATION")?.message).toContain("只能引用");
  });
});

describe("M1 deterministic judge — bundle recommendations", () => {
  const composition = { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 };
  const reason = (items: [string, string][]) => items.map(([dishId, tagId]) => ({ dishId, tagIds: [tagId] }));

  it("accepts a complete main+drink bundle under budget with exact coverage", () => {
    const p = proposal([["d-rice-egg", 1], ["d-tea", 1]], { reasons: reason([["d-rice-egg", "category:main"], ["d-tea", "category:drink"]]) });
    const verdict = judge(p, { type: "bundle", composition });
    expect(verdict.pass).toBe(true);
    expect(verdict.totalCents).toBe(1800);
    expect(verdict.coverage).toMatchObject({ main: { need: 1, got: 1 }, drink: { need: 1, got: 1 } });
  });

  it("rejects total over budget even when every single item is individually affordable", () => {
    const p = proposal([["d-rice-spicy", 1], ["d-milktea", 1]], { reasons: reason([["d-rice-spicy", "spice:hot"], ["d-milktea", "category:drink"]]) });
    const verdict = judge(p, { type: "bundle", composition, constraints: constraints({ budget: 20 }) });
    expect(verdict.pass).toBe(false);
    expect(verdict.totalCents).toBe(2450);
    expect(codes(verdict)).toContain("OVER_BUDGET");
    expect(verdict.violations.find((v) => v.code === "OVER_BUDGET")?.message).toContain("¥4.50");
  });

  it("requires exact composition: missing or extra categories are both rejected", () => {
    const missing = judge(proposal([["d-rice-egg", 1]]), { type: "bundle", composition });
    expect(codes(missing)).toContain("BUNDLE_MISMATCH");
    expect(missing.violations.find((v) => v.code === "BUNDLE_MISMATCH")?.message).toContain("饮品需要 1 份、方案给了 0 份");
    const extra = judge(proposal([["d-rice-egg", 2], ["d-tea", 1]]), { type: "bundle", composition });
    expect(codes(extra)).toContain("BUNDLE_MISMATCH");
    expect(extra.violations.find((v) => v.code === "BUNDLE_MISMATCH")?.message).toContain("主食需要 1 份、方案给了 2 份");
  });

  it("will not use unverified categories or unverified combo parts to fill a bundle", () => {
    const unknown = judge(proposal([["d-unknown", 1], ["d-tea", 1]], { reasons: reason([["d-unknown", "price:le10"], ["d-tea", "category:drink"]]) }), { type: "bundle", composition });
    expect(codes(unknown)).toEqual(expect.arrayContaining(["PRICE_UNKNOWN", "CATEGORY_UNVERIFIED", "BUNDLE_MISMATCH"]));
    const badCombo = judge(proposal([["d-combo-bad", 1]], { reasons: reason([["d-combo-bad", "category:main"]]) }), { type: "bundle", composition });
    expect(codes(badCombo)).toEqual(expect.arrayContaining(["COMBO_UNVERIFIED", "BUNDLE_MISMATCH"]));
  });

  it("recognizes a verified combo SKU that supplies multiple parts", () => {
    const verdict = judge(proposal([["d-combo", 1]], { reasons: reason([["d-combo", "category:main"]]) }), { type: "bundle", composition, constraints: constraints({ budget: 20 }) });
    expect(verdict.pass).toBe(true);
    expect(verdict.coverage?.main?.got).toBe(1);
    expect(verdict.coverage?.drink?.got).toBe(1);
    expect(verdict.totalCents).toBe(2000);
  });

  it("enforces the anchor-store rule for bundles", () => {
    const onlyMain = { main: 1, snack: 0, drink: 0, soup: 0, dessert: 0 };
    const ok = judge(proposal([["d-rice-egg", 1]]), { type: "bundle", composition: onlyMain, constraints: constraints({ store: "阿婆饭档口" }) });
    expect(ok.pass).toBe(true);
    const noAnchor = judge(proposal([["d-rice-egg", 1]]), { type: "bundle", composition: onlyMain, constraints: constraints({ store: "茶饮档口" }) });
    expect(codes(noAnchor)).toContain("ANCHOR_STORE_MISSING");
  });
});
