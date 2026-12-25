import { describe, expect, it } from "vitest";
import { sampleMenu } from "@/lib/sample-menu";
import { agentConstraints } from "@/lib/engine";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { judgeMembershipProposal, judgeProposal } from "@/lib/agent/judge";
import { buildAgentToolContext } from "@/lib/agent/tools";
import { buildBundlePlanCandidates } from "@/lib/agent/plan-candidates";
import { runMealAgent } from "@/lib/agent/loop";
import { defaultConstraints, type MenuItem, type Constraints } from "@/lib/types";
import type { AgentContext } from "@/lib/agent/types";
import { dish, testMenu } from "./agent-fixtures";

const mainDrink = { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 };
function context(menu: MenuItem[], patch: Partial<Constraints> = {}): AgentContext {
  return {
    mode: "live", menu, cards: buildEvidenceCards(menu, { mode: "live" }),
    message: "搭配一餐", recommendationType: "bundle", composition: mainDrink,
    constraints: { ...defaultConstraints, budget: 40, ...patch },
    model: async () => { throw new Error("unexpected model call"); },
  };
}
function plans(ctx: AgentContext) {
  const toolCtx = buildAgentToolContext(ctx.menu, ctx.cards, ctx.constraints, ctx.recommendationType);
  return buildBundlePlanCandidates({ ctx, toolCtx });
}
function proposal(...ids: string[]) {
  return { title: "测试", summary: "", items: ids.map(dishId => ({ dishId, quantity: 1 })), reasons: [] };
}

describe("Agent constraints and fallback", () => {
  it("can actually assemble a demo meal offline without inventing verified ingredients", () => {
    const ctx = context(sampleMenu, { budget: 20 });
    ctx.mode = "demo";
    ctx.cards = buildEvidenceCards(sampleMenu, { mode: "demo" });
    const choices = plans(ctx);
    expect(choices.length).toBeGreaterThan(0);
    for (const row of choices.flatMap(choice => choice.items)) {
      const item = sampleMenu.find(d => d.id === row.dishId);
      expect(item?.category_verified).toBe(true);
      expect(item?.ingredients_verified).toBe(false);
    }
  });
  it("does not relax the selected budget or overwrite the selected spice level", () => {
    const form = { ...defaultConstraints, budget: 15, spice: "none" as const };
    const result = agentConstraints("30元以内，主食重辣", form, { spice: "hot", spiceByCategory: { main: "hot" } });
    expect(result.budget).toBe(15);
    expect(result.spice).toBe("none");
    expect(result.spiceByCategory).toBeUndefined();
    expect(agentConstraints("10元以内", form, {}).budget).toBe(10);
  });
  it("excludes drinks even when a combo name omits the drink", () => {
    const ctx = context(testMenu(), { exclude: ["饮品"] });
    expect(plans(ctx)).toEqual([]);
    expect(judgeMembershipProposal(proposal("d-combo"), ctx).pass).toBe(false);
  });
  it("quotes each over-budget alternative individually instead of adding unrelated options", async () => {
    const ctx = context(testMenu(), { budget: 10 });
    const result = await runMealAgent({ ...ctx, recommendationType: "single",
      model: async () => ({ action: "compromise", proposal: proposal("d-rice-egg", "d-tea") }) });
    expect(result.ok && result.result.compromise?.differences[0]).toMatchObject({
      actual: "超值自选盖浇饭 ¥12", difference: "这道菜超出预算 ¥2。"
    });
  });
  it.each([
    ["鸡蛋炒饭", [], false],
    ["蛋炒饭", [], false],
    ["招牌饭", ["鸡蛋"], false],
    ["招牌饭", ["鸡蛋"], true],
  ] as const)("blocks known conflicts even in compromise %s %j %s", (name, ingredients, ingredients_verified) => {
    const ctx = context([dish({ id: "m", name, ingredients: [...ingredients], ingredients_verified })], { allergies: ["鸡蛋"] });
    const result = judgeMembershipProposal(proposal("m"), ctx);
    expect(result.pass).toBe(false);
    expect(result.violations.map(v => v.code)).toContain("DIETARY_RESTRICTED");
  });
  it.each([
    ["d-unknown", {}, "PRICE_UNKNOWN"],
    ["d-combo-bad", {}, "COMBO_UNVERIFIED"],
    ["d-tea", { canteen: "二食堂" }, "CANTEEN_MISMATCH"],
    ["d-tea", { store: "另一家店" }, "ANCHOR_STORE_MISSING"],
  ] as const)("cannot use compromise to bypass %s %j", (id, patch, code) => {
    expect(judgeMembershipProposal(proposal(id), context(testMenu(), patch)).violations.map(v => v.code)).toContain(code);
  });
  it("does not treat an extra loose drink as a combo bonus", () => {
    const result = judgeProposal(proposal("d-combo", "d-tea"), context(testMenu()));
    expect(result.violations.map(v => v.code)).toContain("BUNDLE_MISMATCH");
  });
  it("distinguishes identical window labels across canteens", () => {
    const menu = [dish({ id: "m", name: "牛肉饭" }), dish({ id: "d", name: "豆浆", category: "drink", canteen: "二食堂" })];
    expect(plans(context(menu))[0]).toMatchObject({ tier: "cross_store", storeCount: 2 });
  });
  it("supports a named anchor window with a drink from another store", () => {
    const menu = testMenu().filter(d => ["d-rice-egg", "d-tea"].includes(d.id));
    expect(plans(context(menu, { store: "阿婆饭档口" }))[0]).toMatchObject({ tier: "cross_store" });
  });
  it("does not pad an accepted partial selection with unrelated exact plans", async () => {
    const ctx = context(testMenu(), { allergies: ["花生"] });
    const result = await runMealAgent({ ...ctx, model: async () => ({ action: "final_plans", planIds: ["candidate:d-combo"] }) });
    expect(result.ok && result.result.plans.map(p => p.id)).toEqual(["candidate:d-combo"]);
  });
});
