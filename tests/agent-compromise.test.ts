import { describe, expect, it } from "vitest";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { judgeMembershipProposal } from "@/lib/agent/judge";
import { buildCompromiseDisclosure } from "@/lib/agent/compromise";
import { runMealAgent } from "@/lib/agent/loop";
import type { AgentProposal, AgentTraceEvent, ModelCall } from "@/lib/agent/types";
import { defaultConstraints, type Constraints } from "@/lib/types";
import { dish, testMenu } from "./agent-fixtures";

const menu = testMenu();
const cards = buildEvidenceCards(menu, { mode: "live" });
const bundle = { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 };
const full = { main: 1, snack: 1, drink: 1, soup: 0, dessert: 0 };

function scripted(responses: unknown[], calls: string[] = []): ModelCall {
  return async (_system, user) => {
    calls.push(user);
    if (!responses.length) throw new Error("script exhausted");
    return responses.shift();
  };
}

function proposal(items: [string, string[]][], title = "测试方案", summary = ""): AgentProposal {
  return { title, summary, items: items.map(([dishId]) => ({ dishId, quantity: 1 })), reasons: items.map(([dishId, tagIds]) => ({ dishId, tagIds })) };
}

describe("AI-led compromise plans: membership-only judge", () => {
  it("membership judge accepts over-budget / unverified-allergy fallback but keeps deviations as advisories", () => {
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 10, allergies: ["鸡蛋"] };
    const verdict = judgeMembershipProposal(proposal([["d-rice-spicy", ["category:main"]], ["d-snack", ["category:snack"]], ["d-tea", ["category:drink"]]]), { menu, cards, mode: "live", recommendationType: "bundle", constraints: c, composition: full });
    expect(verdict.pass).toBe(true);
    expect(verdict.violations).toEqual([]);
    expect(verdict.checks).toEqual([expect.objectContaining({ id: "menu", pass: true })]);
    expect(verdict.advisories?.map((v) => v.code)).toEqual(expect.arrayContaining(["INGREDIENTS_UNVERIFIED", "OVER_BUDGET"]));
    expect(verdict.advisories?.find((v) => v.code === "OVER_BUDGET")?.details).toMatchObject({ totalCents: 3150, budgetCents: 1000, overCents: 2150 });
  });

  it("membership judge still rejects invented dishes — only real menu membership is enforced", () => {
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 20 };
    const invented = judgeMembershipProposal(proposal([["d-made-up", ["category:main"]]]), { menu, cards, mode: "live", recommendationType: "single", constraints: c, composition: bundle });
    expect(invented.pass).toBe(false);
    expect(invented.violations.map((v) => v.code)).toEqual(["UNKNOWN_DISH"]);
    const option = judgeMembershipProposal(proposal([["d-option", ["price:le10"]]]), { menu, cards, mode: "live", recommendationType: "single", constraints: c, composition: bundle });
    expect(option.pass).toBe(false);
    expect(option.violations.map((v) => v.code)).toEqual(["OPTION_NOT_ALLOWED"]);
  });

  it("egg allergy with unverified ingredients: strict final is rejected, AI then submits a name-safe compromise which is accepted with risk advisories", async () => {
    const allergyMenu = [
      dish({ id: "u-rice", name: "香菇滑鸡饭", subcategory: "米饭餐", price: 14, ingredients: [], ingredients_verified: false }),
      dish({ id: "u-egg", name: "番茄鸡蛋盖浇饭", subcategory: "米饭餐", price: 12, ingredients: [], ingredients_verified: false }),
      dish({ id: "u-drink", name: "豆奶", category: "drink", subcategory: "乳饮豆饮", price: 4, ingredients: [], ingredients_verified: false }),
    ];
    const allergyCards = buildEvidenceCards(allergyMenu, { mode: "live" });
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 20, allergies: ["鸡蛋"] };
    const safe = proposal([["u-rice", ["category:main"]], ["u-drink", ["category:drink"]]], "按菜名避开鸡蛋的保守参考", "AI按菜名避开鸡蛋；配料与交叉接触未核实，过敏请向窗口确认。");
    const calls: string[] = [];
    const traces: AgentTraceEvent[] = [];
    const model = scripted([
      { action: "final", note: "想直接提交完全方案", proposal: safe },
      { action: "compromise", note: "配料未核实，改为明示风险的折中方案", proposal: safe },
    ], calls);
    const outcome = await runMealAgent({ menu: allergyMenu, cards: allergyCards, mode: "live", message: "20元以内，想吃饭配饮料，鸡蛋过敏", recommendationType: "bundle", composition: bundle, constraints: c, model, onTrace: (e) => traces.push(e) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.satisfaction).toBe("partial");
    expect(outcome.result.compromise).not.toBeNull();
    expect(outcome.result.compromise?.reasons.join("；")).toContain("配料/过敏原信息未核实");
    expect(outcome.result.compromise?.reasons.join("；")).toContain("过敏原：鸡蛋");
    const allergyDiff = outcome.result.compromise?.differences.find((d) => d.code === "INGREDIENTS_UNVERIFIED");
    expect(allergyDiff?.requirement).toContain("过敏原：鸡蛋");
    expect(allergyDiff?.actual).toContain("香菇滑鸡饭");
    expect(allergyDiff?.actual).toContain("豆奶");
    expect(allergyDiff?.difference).toContain("无法确认完全不含鸡蛋");
    expect(allergyDiff?.difference).toContain("窗口确认");
    expect(outcome.result.items.map((i) => i.card.dishId)).toEqual(["u-rice", "u-drink"]);
    expect(outcome.result.items.some((i) => i.card.name.includes("蛋"))).toBe(false);
    expect(outcome.result.advisories.map((a) => a.code)).toEqual(["INGREDIENTS_UNVERIFIED", "INGREDIENTS_UNVERIFIED"]);
    expect(outcome.result.summary).toContain("请向窗口确认");
    expect(outcome.result.stats).toMatchObject({ judgeAttempts: 2, repairs: 1, modelCalls: 2 });
    const judgeEvents = outcome.result.trace.filter((e): e is Extract<AgentTraceEvent, { type: "judge" }> => e.type === "judge");
    expect(judgeEvents.map((e) => e.pass)).toEqual([false, true]);
    expect(judgeEvents[1].membershipOnly).toBe(true);
    expect(judgeEvents[1].advisories?.length).toBe(2);
    expect(traces.some((e) => e.type === "status" && e.stage === "done" && e.message.includes("折中方案来源核验通过"))).toBe(true);
    // The first prompt exposes the full structurally usable pool, including the obviously egg-named dish; AI owns avoidance.
    const firstPayload = JSON.parse(calls[0]);
    expect(firstPayload.task.requestedConstraints.allergies).toEqual(["鸡蛋"]);
    expect(firstPayload.task.eligibleSnapshot.total).toBe(3);
    expect(firstPayload.task.requestedConstraints.budget).toBe(20);
  });

  it("budget conflict: AI first says cannot_satisfy, system nudges it to produce a budget-saving reduced plan", async () => {
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 20 };
    const reduced = proposal([["d-rice-egg", ["category:main"]], ["d-tea", ["category:drink"]]], "保预算减配：少一份小吃", "20元内保留主食和饮品，少一份配菜小吃；若保留小吃需增加预算。");
    const calls: string[] = [];
    const outcome = await runMealAgent({ menu, cards, mode: "live", message: "20元以内，想吃饭配一杯喝的，加一份小吃", recommendationType: "bundle", composition: full, constraints: c, model: scripted([
      { action: "cannot_satisfy", note: "20元内凑不齐主食小吃饮品三样。" },
      { action: "compromise", note: "改为少一份小吃的保预算方案", proposal: reduced },
    ], calls) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.satisfaction).toBe("partial");
    expect(outcome.result.compromise?.reasons.join("；")).toContain("无法凑齐原定组成");
    expect(outcome.result.compromise?.reasons.join("；")).toContain("配菜／小吃少 1 份");
    const reducedDiff = outcome.result.compromise?.differences.find((d) => d.code === "BUNDLE_MISMATCH");
    expect(reducedDiff?.requirement).toMatch(/主食×1.*配菜／小吃×1.*饮品×1/);
    expect(reducedDiff?.actual).toMatch(/主食×1.*饮品×1/);
    expect(reducedDiff?.difference).toContain("配菜／小吃少 1 份");
    expect(outcome.result.title).toContain("少一份小吃");
    expect(outcome.result.totalCents).toBe(1800);
    expect(outcome.result.budgetCents).toBe(2000);
    expect(outcome.result.items.map((i) => i.card.dishId)).toEqual(["d-rice-egg", "d-tea"]);
    expect(outcome.result.advisories.map((a) => a.code)).toEqual(["BUNDLE_MISMATCH"]);
    expect(outcome.result.advisories[0].message).toContain("配菜／小吃需要 1 份、方案给了 0 份");
    expect(outcome.result.stats).toMatchObject({ modelCalls: 2, judgeAttempts: 1, repairs: 0 });
    expect(outcome.result.trace.some((e) => e.type === "status" && e.stage === "repair" && e.message.includes("折中替代方案"))).toBe(true);
    expect(JSON.parse(calls[1]).history.some((h: { role: string; observation?: { error?: string } }) => h.role === "tool_observation" && h.observation?.error?.includes("action=compromise"))).toBe(true);
  });

  it("keep-all-dishes fallback may exceed budget and exposes exact shortfall for a budget increase", async () => {
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 20 };
    const fullPlan = proposal([["d-rice-egg", ["category:main"]], ["d-snack", ["category:snack"]], ["d-tea", ["category:drink"]]], "保组成加预算：全套保留", "主食、小吃、饮品都保留，合计¥28，比¥20预算多¥8；预算需加到约¥28。若坚持¥20，可减掉小吃或换更便宜的方案。");
    const outcome = await runMealAgent({ menu, cards, mode: "live", message: "20元以内，要主食、小吃、饮品各一份", recommendationType: "bundle", composition: full, constraints: c, model: scripted([{ action: "compromise", note: "完整组成保留，提示需要加预算", proposal: fullPlan }]) });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.satisfaction).toBe("partial");
    expect(outcome.result.compromise?.reasons.join("；")).toContain("预算不足");
    expect(outcome.result.compromise?.reasons.join("；")).toContain("超过预算 ¥20");
    const budgetDiff = outcome.result.compromise?.differences.find((d) => d.code === "OVER_BUDGET");
    expect(budgetDiff?.requirement).toContain("不超过 ¥20");
    expect(budgetDiff?.actual).toContain("¥28");
    expect(budgetDiff?.difference).toContain("超出预算 ¥8");
    expect(budgetDiff?.difference).toContain("至少增加到约 ¥28");
    expect(outcome.result.totalCents).toBe(2800);
    expect(outcome.result.budgetCents).toBe(2000);
    const over = outcome.result.advisories.find((a) => a.code === "OVER_BUDGET");
    expect(over?.message).toContain("需增加约 ¥8");
    expect(over?.message).toContain("建议至少约 ¥28");
    expect(over?.details).toMatchObject({ totalCents: 2800, budgetCents: 2000, overCents: 800 });
    expect(outcome.result.items).toHaveLength(3);
  });

  it("renders spice and canteen deviations as explicit original-vs-offered rows", () => {
    const c: Constraints = { ...structuredClone(defaultConstraints), budget: 20, spice: "none", canteen: "本部北区" };
    const p = proposal([["d-rice-spicy", ["category:main"]]], "折中单品");
    const d = buildCompromiseDisclosure({
      proposal: p, constraints: c, recommendationType: "single", composition: bundle, menu,
      verdict: { totalCents: 1550 },
      advisories: [
        { code: "SPICE_MISMATCH", dishId: "d-rice-spicy", message: "辣度不符" },
        { code: "CANTEEN_MISMATCH", dishId: "d-rice-spicy", message: "食堂不符" },
      ],
    });
    expect(d.reasons.join("；")).toContain("香辣鸡肉饭（辣味）");
    expect(d.reasons.join("；")).toContain("不在指定的「本部北区」");
    const spice = d.differences.find((row) => row.code === "SPICE_MISMATCH");
    expect(spice).toMatchObject({ requirement: "辣度：不辣", actual: "当前菜品：香辣鸡肉饭（辣味）" });
    expect(spice?.difference).toContain("辣度证据与要求不一致");
    const canteen = d.differences.find((row) => row.code === "CANTEEN_MISMATCH");
    expect(canteen?.requirement).toBe("食堂：本部北区");
    expect(canteen?.actual).toContain("香辣鸡肉饭");
    expect(canteen?.difference).toContain("不属于用户指定的食堂");
  });
});
