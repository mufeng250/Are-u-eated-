import { describe, expect, it } from "vitest";
import { runMealAgent } from "@/lib/agent/loop";
import type { AgentTraceEvent, ModelCall } from "@/lib/agent/types";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { defaultConstraints, type Constraints } from "@/lib/types";
import { testMenu } from "./agent-fixtures";

const menu = testMenu();
const cards = buildEvidenceCards(menu, { mode: "live" });

function baseContext(model: ModelCall, overrides: Record<string, unknown> = {}) {
  const constraints: Constraints = { ...structuredClone(defaultConstraints), budget: 20 };
  return {
    menu,
    cards,
    mode: "live" as const,
    message: "20元以内，想吃饭配一杯喝的",
    recommendationType: "bundle" as const,
    composition: { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 },
    constraints,
    model,
    ...overrides,
  };
}

function scripted(responses: unknown[], calls: { system: string; user: string }[] = []): ModelCall {
  return async (system, user) => {
    calls.push({ system, user });
    if (!responses.length) throw new Error("script exhausted");
    return responses.shift();
  };
}

const goodFinal = {
  action: "final",
  note: "看到法官说超预算，换便宜一点的合法组合",
  proposal: {
    title: "番茄鸡蛋饭配柠檬水",
    summary: "有主食有饮品，合计 18 元，在 20 元预算内。",
    items: [
      { dishId: "d-rice-egg", quantity: 1 },
      { dishId: "d-tea", quantity: 1 },
    ],
    reasons: [
      { dishId: "d-rice-egg", tagIds: ["category:main", "price:10_15"] },
      { dishId: "d-tea", tagIds: ["category:drink", "price:le10"] },
    ],
  },
};

describe("M2 bounded Agent loop with tools, judge feedback and revision", () => {
  it("chooses its own tools, gets rejected by the judge for overspending, then revises to a passing plan", async () => {
    const calls: { system: string; user: string }[] = [];
    const emitted: AgentTraceEvent[] = [];
    const firstBadFinal = {
      action: "final",
      note: "先配一份香辣鸡肉饭和珍珠奶茶",
      proposal: {
        title: "香辣鸡肉饭配珍珠奶茶",
        summary: "一饭一奶茶。",
        items: [
          { dishId: "d-rice-spicy", quantity: 1 },
          { dishId: "d-milktea", quantity: 1 },
        ],
        reasons: [
          { dishId: "d-rice-spicy", tagIds: ["spice:hot", "category:main"] },
          { dishId: "d-milktea", tagIds: ["category:drink"] },
        ],
      },
    };
    const responses = [
      { action: "list_tags", note: "先看看有哪些类别标签可用", arguments: { kind: "category" } },
      { action: "search_menu", note: "先找主食候选", arguments: { tags: ["category:main"], keywords: ["饭"], limit: 5 } },
      { action: "search_menu", note: "再找饮品候选", arguments: { tags: ["category:drink"], limit: 5 } },
      firstBadFinal,
      goodFinal,
    ];
    const model = scripted(responses, calls);
    const outcome = await runMealAgent(baseContext(model, { onTrace: (event: AgentTraceEvent) => emitted.push(event), userRules: "- 喜欢热乎的，别太甜", personalHints: [{ dishId: "d-soup", name: "紫菜蛋花汤", reason: "你最近浏览过这道菜" }] }));

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const { result } = outcome;
    expect(result.title).toBe("番茄鸡蛋饭配柠檬水");
    expect(result.items.map((item) => [item.card.dishId, item.quantity])).toEqual([["d-rice-egg", 1], ["d-tea", 1]]);
    expect(result.totalCents).toBe(1800);
    expect(result.budgetCents).toBe(2000);
    expect(result.fulfillment).toBe("pickup");
    expect(result.items[0].citedTags.map((tag) => tag.id)).toEqual(["category:main", "price:10_15"]);
    expect(result.items[1].citedTags.map((tag) => tag.id)).toEqual(["category:drink", "price:le10"]);
    expect(result.stats).toEqual({ modelCalls: 5, toolCalls: 3, steps: 5, judgeAttempts: 2, repairs: 1 });
    expect(emitted.length).toBe(result.trace.length);

    const toolEvents = result.trace.filter((event): event is Extract<AgentTraceEvent, { type: "tool" }> => event.type === "tool");
    expect(toolEvents.map((event) => event.tool)).toEqual(["list_tags", "search_menu", "search_menu"]);
    expect(toolEvents.every((event) => event.ok)).toBe(true);
    expect(JSON.stringify(toolEvents[2].data)).toContain("d-milktea");
    const judgeEvents = result.trace.filter((event): event is Extract<AgentTraceEvent, { type: "judge" }> => event.type === "judge");
    expect(judgeEvents.map((event) => event.pass)).toEqual([false, true]);
    expect(judgeEvents[0].violations.map((v) => v.code)).toEqual(["OVER_BUDGET"]);
    expect(judgeEvents[1].checks.every((check) => check.pass)).toBe(true);
    expect(result.trace.some((event) => event.type === "status" && event.stage === "repair")).toBe(true);

    // The model is a real decision maker here: the judge's structured rejection is fed back to it.
    const lastPayload = JSON.parse(calls.at(-1)!.user);
    expect(lastPayload.userRules).toBe("- 喜欢热乎的，别太甜");
    expect(lastPayload.personalHints[0].dishId).toBe("d-soup");
    expect(lastPayload.remainingRepairs).toBe(1);
    expect(lastPayload.history.some((entry: { role: string; pass?: boolean; violations?: { code: string }[] }) => entry.role === "judge" && entry.pass === false && entry.violations?.some((v) => v.code === "OVER_BUDGET"))).toBe(true);
    expect(lastPayload.history.some((entry: { role: string; tool?: string }) => entry.role === "tool_observation" && entry.tool === "search_menu")).toBe(true);
    expect(calls[0].system).toContain("校园点餐规划 Agent");
    expect(calls[0].system).toContain("法官仍核对菜单来源、窗口、份数上限、已知价格和明确的食材冲突");
    expect(calls[0].system).not.toContain("- 喜欢热乎的"); // user rules stay data, not concatenated into the identity card
  });

  it("never lets a fabricated dish pass: exhausted after judge rejects and returns actionable violations", async () => {
    const bad = {
      action: "final",
      note: "编一个听起来不错的菜",
      proposal: {
        title: "不存在的菜",
        summary: "模型幻觉测试。",
        items: [{ dishId: "d-made-up", quantity: 1 }],
        reasons: [{ dishId: "d-made-up", tagIds: ["category:main"] }],
      },
    };
    const outcome = await runMealAgent(baseContext(scripted([bad, bad]), { maxRepairs: 0 }));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("exhausted");
    expect(outcome.error).toContain("不在当前");
    expect(outcome.stats.judgeAttempts).toBe(1);
    const lastJudge = outcome.trace.filter((e) => e.type === "judge").at(-1);
    expect(lastJudge && lastJudge.type === "judge" && lastJudge.violations[0].code).toBe("UNKNOWN_DISH");
  });

  it("allows two revisions and still fails explicitly if the model repeats an illegal plan three times", async () => {
    const badCite = {
      action: "final",
      note: "引用一个并不存在的标签",
      proposal: {
        title: "引用错误",
        summary: "番茄鸡蛋盖浇饭。",
        items: [{ dishId: "d-rice-egg", quantity: 1 }],
        reasons: [{ dishId: "d-rice-egg", tagIds: ["spice:none"] }],
      },
    };
    const outcome = await runMealAgent(baseContext(scripted([badCite, badCite, badCite])));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("exhausted");
    expect(outcome.stats.judgeAttempts).toBe(3);
    expect(outcome.stats.repairs).toBe(2);
    expect(outcome.stats.modelCalls).toBe(3);
    expect(outcome.error).toContain("UNSUPPORTED_CITATION".length ? "只能引用" : "");
    const judges = outcome.trace.filter((e) => e.type === "judge");
    expect(judges).toHaveLength(3);
    expect(judges.every((e) => e.type === "judge" && !e.pass && e.violations.some((v) => v.code === "UNSUPPORTED_CITATION"))).toBe(true);
  });

  it("bounds the loop when the model keeps calling tools and never submits a plan", async () => {
    const lookup = { action: "search_menu", note: "再查一次", arguments: { tags: ["category:main"], limit: 2 } };
    const outcome = await runMealAgent(baseContext(scripted([lookup, lookup]), { maxSteps: 2 }));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("exhausted");
    expect(outcome.error).toContain("用完了 2 步");
    expect(outcome.stats).toMatchObject({ steps: 2, modelCalls: 2, toolCalls: 2 });
  });

  it("rejects malformed model actions instead of crashing or pretending success", async () => {
    const outcome = await runMealAgent(baseContext(scripted([{ notAnAction: true }, { notAnAction: true }, { notAnAction: true }])));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("invalid");
    expect(outcome.error).toContain("没有按协议");
    expect(outcome.stats.modelCalls).toBe(3);
  });

  it("supports cannot_satisfy only when the menu has no usable dish at all", async () => {
    const outcome = await runMealAgent(baseContext(scripted([{ action: "cannot_satisfy", note: "菜池里没有任何可给出的菜品，不能编造菜品充数。" }]), { menu: [], cards: [] }));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("cannot_satisfy");
    expect(outcome.error).toContain("没有任何可给出的菜品");
    expect(outcome.stats.judgeAttempts).toBe(0);
    const last = outcome.trace.at(-1);
    expect(last?.type).toBe("status");
  });

  it("stops on the caller's abort signal", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("用户取消", "AbortError"));
    await expect(runMealAgent(baseContext(scripted([goodFinal]), { signal: controller.signal }))).rejects.toThrow("用户取消");
  });

  it("carries delivery fulfillment into the prompt and result without changing exact judging", async () => {
    const calls: { system: string; user: string }[] = [];
    const outcome = await runMealAgent(baseContext(scripted([goodFinal], calls), { fulfillment: "delivery" }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.fulfillment).toBe("delivery");
    expect(outcome.result.satisfaction).toBe("exact");
    const payload = JSON.parse(calls[0].user);
    expect(payload.task.fulfillment).toBe("delivery");
    expect(payload.task.note).toContain("delivery 表示外卖");
  });
});
