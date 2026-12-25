import { describe, expect, it } from "vitest";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { buildAgentToolContext } from "@/lib/agent/tools";
import { buildBundlePlanCandidates } from "@/lib/agent/plan-candidates";
import { runMealAgent } from "@/lib/agent/loop";
import { judgeProposal } from "@/lib/agent/judge";
import type { AgentContext, ModelCall } from "@/lib/agent/types";
import { defaultConstraints } from "@/lib/types";
import { dish } from "./agent-fixtures";

const full = { main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 };
function menuFor() {
  return [
    dish({ id: "m-ready", name: "现成鸡堡套餐", category: "main", subcategory: "汉堡", meal_kind: "combo", combo_verified: true, combo_parts: { main: 1, snack: 1, drink: 1 }, price: 13, canteen: "一食堂", location: "一楼 · A套餐店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-same-main", name: "同店招牌饭", category: "main", subcategory: "米饭餐", price: 12, canteen: "一食堂", location: "一楼 · B同店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-same-snack", name: "同店炸鸡块", category: "snack", subcategory: "鸡肉小吃", price: 5, canteen: "一食堂", location: "一楼 · B同店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-same-drink", name: "同店豆奶", category: "drink", subcategory: "乳饮豆饮", price: 3, canteen: "一食堂", location: "一楼 · B同店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-cross-main", name: "便宜炒饭", category: "main", subcategory: "炒饭", price: 6, canteen: "一食堂", location: "一楼 · C主食店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-cross-snack", name: "便宜鸡排", category: "snack", subcategory: "鸡肉小吃", price: 2, canteen: "一食堂", location: "二楼 · D小吃店", ingredients: [], ingredients_verified: false }),
    dish({ id: "m-cross-drink", name: "便宜汽水", category: "drink", subcategory: "水与汽水", price: 1, canteen: "二食堂", location: "一楼 · E饮料店", ingredients: [], ingredients_verified: false }),
  ];
}
function setup(menu = menuFor(), budget = 20, composition = full) {
  const cards = buildEvidenceCards(menu, { mode: "live" });
  const constraints = { ...structuredClone(defaultConstraints), budget };
  const toolCtx = buildAgentToolContext(menu, cards, constraints, "bundle");
  const ctx = { menu, cards, mode: "live", message: "来一份主食小吃和饮品", recommendationType: "bundle", fulfillment: "pickup", composition, constraints, model: (async () => { throw new Error("script"); }) as ModelCall } as unknown as AgentContext;
  return { menu, cards, constraints, toolCtx, ctx };
}
function scripted(responses: unknown[], calls: unknown[] = []): ModelCall {
  return async (_system, user) => { calls.push(JSON.parse(user)); if (!responses.length) throw new Error("script exhausted"); return responses.shift(); };
}

describe("multi-plan bundle Agent: tiered deterministic candidates + AI selection + per-plan judge", () => {
  it("factory classifies ready combo > same-store loose > cross-store loose and deduplicates", () => {
    const { ctx, toolCtx } = setup();
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    const ranks = candidates.map((c) => c.tier);
    expect(ranks[0]).toBe("ready_combo");
    expect(candidates[0]).toMatchObject({ id: "candidate:m-ready", totalCents: 1300, tier: "ready_combo", storeCount: 1 });
    expect(new Set(candidates.map((c) => c.id)).size).toBe(candidates.length);
    const same = candidates.find((c) => c.tier === "same_store");
    expect(same).toMatchObject({ totalCents: 2000, storeCount: 1 });
    expect(same?.items.every((row) => row.dishId.startsWith("m-same-"))).toBe(true);
    const cross = candidates.find((c) => c.tier === "cross_store");
    expect(cross).toBeDefined();
    expect(cross?.storeCount).toBeGreaterThan(1);
    // Lexicographic: no cheaper cross-store candidate may jump ahead of a higher tier.
    const lastReady = ranks.lastIndexOf("ready_combo"), lastSame = ranks.lastIndexOf("same_store"), firstCross = ranks.indexOf("cross_store");
    expect(lastReady).toBeLessThan(lastSame);
    expect(lastSame).toBeLessThan(firstCross);
    expect(cross?.totalCents).toBeLessThan(same?.totalCents ?? 0);
  });

  it("AI gives three candidates in reverse tier order; system still ranks ready > same > cross and judges each independently", async () => {
    const { ctx, toolCtx } = setup();
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    const cross = candidates.find((c) => c.tier === "cross_store")!;
    const calls: any[] = [];
    const same = candidates.find((c) => c.tier === "same_store")!;
    const ready = candidates.find((c) => c.tier === "ready_combo")!;
    const model = scripted([{ action: "final_plans", note: "故意按低价顺序提交", planIds: [cross.id, same.id, ready.id] }], calls);
    const outcome = await runMealAgent({ ...ctx, model });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(calls[0].planCandidates.length).toBeGreaterThanOrEqual(3);
    expect(calls[0].task.deliverable).toContain("final_plans");
    // Candidate view gives real dish names so the model can judge soft preferences (e.g. Western fast food).
    expect(calls[0].planCandidates[0].items.map((i: any) => i.name)).toContain("现成鸡堡套餐");
    expect(outcome.result.plans.map((p) => p.tier)).toEqual(["ready_combo", "same_store", "cross_store"]);
    expect(outcome.result.plans.map((p) => p.rank)).toEqual([1, 2, 3]);
    expect(outcome.result.plans.every((p) => p.satisfaction === "exact")).toBe(true);
    expect(outcome.result.plans.map((p) => p.totalCents)).toEqual([1300, 2000, cross.totalCents]);
    expect(outcome.result.plans.every((p) => p.items.every((i) => i.citedTags.length > 0 && i.imageUrl === null))).toBe(true);
    // Legacy top-level fields mirror the best (primary) plan.
    expect(outcome.result.title).toBe(outcome.result.plans[0].title);
    expect(outcome.result.totalCents).toBe(1300);
    expect(outcome.result.plans.every((p) => p.checks.length > 0)).toBe(true);
  });

  it("only returns as many distinct exact plans as actually exist — never duplicates to fake three", async () => {
    const menu = menuFor().filter((d) => ["m-ready", "m-same-main", "m-same-snack", "m-same-drink"].includes(d.id));
    const { ctx, toolCtx } = setup(menu);
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    expect(candidates.filter((c) => c.tier !== "cross_store").length).toBe(2);
    const outcome = await runMealAgent({ ...ctx, model: scripted([{ action: "final_plans", planIds: candidates.map((c) => c.id) }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.plans).toHaveLength(2);
    expect(new Set(outcome.result.plans.map((p) => p.id)).size).toBe(2);
    expect(outcome.result.plans.map((p) => p.tier)).toEqual(["ready_combo", "same_store"]);
  });

  it("respects an intentional smaller selection for soft preferences: one chosen candidate is not padded with cheap unrelated dishes", async () => {
    const { ctx, toolCtx } = setup();
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    const chosen = candidates.find((c) => c.tier === "same_store")!;
    const outcome = await runMealAgent({ ...ctx, model: scripted([{ action: "final_plans", planIds: [chosen.id] }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.plans).toHaveLength(1);
    expect(outcome.result.plans[0].id).toBe(chosen.id);
    // Auto-fill is only a replacement for judge-rejected picks, not a mandate to force three low-quality cards.
    expect(outcome.result.stats.judgeAttempts).toBe(1);
  });

  it("default main+drink request can use a verified burger set that includes bonus fries; loose items cannot add unrequested snack", async () => {
    const composition = { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 };
    const { ctx, toolCtx } = setup(menuFor(), 20, composition);
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    expect(candidates[0]).toMatchObject({ id: "candidate:m-ready", tier: "ready_combo", totalCents: 1300 });
    expect(candidates[0].summary).toContain("套餐自带的额外份量");
    expect(candidates[0].summary).toContain("配菜／小吃多 1 份");
    const outcome = await runMealAgent({ ...ctx, model: scripted([{ action: "final_plans", planIds: [candidates[0].id] }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.plans[0]).toMatchObject({ tier: "ready_combo", satisfaction: "exact", totalCents: 1300 });
    expect(outcome.result.plans[0].items.map((i) => i.card.dishId)).toEqual(["m-ready"]);

    // Same extra snack from loose items is still rejected strictly.
    const looseExtra = { title: "散件多加小吃", summary: "", items: ["m-same-main", "m-same-snack", "m-same-drink"].map((dishId) => ({ dishId, quantity: 1 })), reasons: [{ dishId: "m-same-main", tagIds: ["category:main"] }, { dishId: "m-same-snack", tagIds: ["category:snack"] }, { dishId: "m-same-drink", tagIds: ["category:drink"] }] };
    const verdict = judgeProposal(looseExtra, { menu: ctx.menu, cards: ctx.cards, mode: "live", recommendationType: "bundle", constraints: ctx.constraints, composition });
    expect(verdict.pass).toBe(false);
    expect(verdict.violations.find((v) => v.code === "BUNDLE_MISMATCH")?.message).toContain("配菜／小吃需要 0 份、方案给了 1 份");
  });

  it("allergy on unverified ingredients yields disclosed partial plans only, each with its own reasons/differences", async () => {
    const { ctx, toolCtx } = setup();
    const allergies = ["鸡蛋"];
    const constraints = { ...ctx.constraints, allergies: [...allergies], avoid: [...allergies] };
    const toolCtxAllergy = buildAgentToolContext(ctx.menu, ctx.cards, constraints, "bundle");
    const candidates = buildBundlePlanCandidates({ ctx: { ...ctx, constraints }, toolCtx: toolCtxAllergy });
    const pick = [candidates[0].id, candidates.find((c) => c.tier === "same_store")!.id];
    const outcome = await runMealAgent({ ...ctx, constraints, model: scripted([{ action: "final_plans", planIds: pick }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.plans).toHaveLength(2);
    expect(outcome.result.plans.every((p) => p.satisfaction === "partial")).toBe(true);
    for (const plan of outcome.result.plans) {
      expect(plan.compromise).not.toBeNull();
      expect(plan.compromise?.reasons.join("；")).toContain("配料/过敏原信息未核实");
      expect(plan.compromise?.differences.some((d) => d.code === "INGREDIENTS_UNVERIFIED")).toBe(true);
      expect(plan.advisories.some((a) => a.code === "INGREDIENTS_UNVERIFIED")).toBe(true);
    }
    // No unsafe/irrelevant unchosen candidate is auto-padded as a partial.
    expect(outcome.result.plans).toHaveLength(pick.length);
  });

  it("rejects invented plan IDs and lets the model retry without accepting fabricated dishes", async () => {
    const { ctx, toolCtx } = setup();
    const candidates = buildBundlePlanCandidates({ ctx, toolCtx });
    const calls: any[] = [];
    const outcome = await runMealAgent({ ...ctx, maxRepairs: 0, model: scripted([
      { action: "final_plans", planIds: ["candidate:made-up"] },
      { action: "final_plans", planIds: [candidates[0].id] },
    ], calls) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.plans[0].id).toBe(candidates[0].id);
    expect(calls[1].history.some((h: any) => h.role === "tool_observation" && String(h.observation?.error).includes("候选外ID"))).toBe(true);
    expect(outcome.result.plans.some((p) => p.items.some((i) => i.card.dishId === "made-up"))).toBe(false);
  });

  it("legacy single final remains backward compatible: plans[0] mirrors the one judged proposal", async () => {
    const { ctx } = setup();
    const proposal = { title: "旧协议方案", summary: "仍可提交单套", items: [{ dishId: "m-ready", quantity: 1 }], reasons: [{ dishId: "m-ready", tagIds: ["category:main"] }] };
    const outcome = await runMealAgent({ ...ctx, model: scripted([{ action: "final", proposal }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.title).toBe("旧协议方案");
    expect(outcome.result.plans).toHaveLength(1);
    expect(outcome.result.plans[0]).toMatchObject({ title: "旧协议方案", totalCents: 1300, satisfaction: "exact", tier: "custom" });
  });
});
