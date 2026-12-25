import { describe, expect, it } from "vitest";
import { deriveAgentWorkflow } from "@/lib/agent/workflow";
import type { AgentResult, AgentTraceEvent } from "@/lib/agent/types";

const status = (seq: number, stage: "thinking" | "tool" | "judging" | "repair" | "done", message: string): AgentTraceEvent => ({ seq, type: "status", stage, message });
const model = (seq: number, step: number, action: "list_tags" | "search_menu" | "get_dish" | "final" | "compromise" | "cannot_satisfy" | "invalid", note: string): AgentTraceEvent => ({ seq, type: "model", step, action, note });
const tool = (seq: number, step: number, name: "list_tags" | "search_menu" | "get_dish", ok = true): AgentTraceEvent => ({ seq, type: "tool", step, tool: name, arguments: {}, ok, summary: ok ? "ok" : "失败" });
const proposal = (seq: number, step: number, attempt: number): AgentTraceEvent => ({ seq, type: "proposal", step, attempt, proposal: { title: "方案", summary: "", items: [{ dishId: "d1", quantity: 1 }], reasons: [{ dishId: "d1", tagIds: ["category:main"] }] } });
const judge = (seq: number, step: number, attempt: number, pass: boolean, violations: { code: string; message: string }[] = [], membershipOnly = false): AgentTraceEvent => ({ seq, type: "judge", step, attempt, pass, checks: [], violations, ...(membershipOnly ? { membershipOnly: true, advisories: [] } : {}) });
const result = (satisfaction: "exact" | "partial", totalCents = 1550): AgentResult => ({
  status: "ok", mode: "live", recommendationType: "bundle", fulfillment: "pickup", title: "方案", summary: "", items: [], totalCents, budgetCents: 2000, satisfaction,
  advisories: satisfaction === "partial" ? [{ code: "BUNDLE_MISMATCH", message: "少一份小吃" }] : [], plans: [],
  compromise: satisfaction === "partial"
    ? { reasons: ["无法凑齐原定组成：配菜／小吃少 1 份"], differences: [{ code: "BUNDLE_MISMATCH", requirement: "套餐组成：主食×1＋配菜／小吃×1＋饮品×1", actual: "当前方案：主食×1＋饮品×1", difference: "配菜／小吃少 1 份" }] }
    : null,
  checks: [], trace: [], stats: { modelCalls: 2, toolCalls: 1, steps: 2, judgeAttempts: 1, repairs: 0 },
});

describe("trace-driven Agent workflow visualization", () => {
  it("idle preview shows five stages and invents no progress", () => {
    const view = deriveAgentWorkflow([], false, null, "");
    expect(view.state).toBe("idle");
    expect(view.badge).toBe("等待开始");
    expect(view.stages.map((s) => s.label)).toEqual(["理解需求", "自主查证", "规划方案", "法官核验", "出餐建议"]);
    expect(view.stages.every((s) => s.state === "idle")).toBe(true);
    expect(view.counts).toEqual({ models: 0, tools: 0, proposals: 0, judges: 0 });
  });

  it("lights up understanding then active research from real trace events", () => {
    const initial = deriveAgentWorkflow([status(0, "thinking", "AI 正在理解预算、口味、忌口与用餐方式…")], true, null, "");
    expect(initial.state).toBe("working");
    expect(initial.stages.find((s) => s.id === "understand")?.state).toBe("active");
    expect(initial.stages.find((s) => s.id === "research")?.state).toBe("idle");

    const researching = deriveAgentWorkflow([status(0, "thinking", "理解…"), status(1, "thinking", "AI 开始规划"), model(2, 1, "list_tags", "先看标签"), tool(3, 1, "list_tags"), model(4, 2, "search_menu", "查主食与饮品"), tool(5, 2, "search_menu"), tool(6, 2, "get_dish", false)], true, null, "");
    expect(researching.stages.map((s) => s.state)).toEqual(["done", "active", "idle", "idle", "idle"]);
    expect(researching.stages[1].detail).toBe("查主食与饮品");
    expect(researching.counts).toMatchObject({ models: 2, tools: 3 });
  });

  it("shows judge rejection as a repair loop, not a fake linear success", () => {
    const view = deriveAgentWorkflow([status(0, "thinking", "理解"), model(1, 1, "get_dish", "看详情"), tool(2, 1, "get_dish"), model(3, 2, "final", "提交"), proposal(4, 2, 1), judge(5, 2, 1, false, [{ code: "OVER_BUDGET", message: "超预算" }])], true, null, "");
    expect(view.stages.find((s) => s.id === "research")?.state).toBe("active");
    expect(view.stages.find((s) => s.id === "research")?.detail).toContain("按法官意见");
    expect(view.stages.find((s) => s.id === "verify")?.state).toBe("warn");
    expect(view.stages.find((s) => s.id === "verify")?.detail).toContain("OVER_BUDGET");
    expect(view.stages.find((s) => s.id === "verify")?.detail).toContain("修订中");
    expect(view.stages.find((s) => s.id === "deliver")?.state).toBe("idle");
  });

  it("distinguishes an exact approved plan from an amber partial fallback", () => {
    const trace = [status(0, "thinking", "理解"), model(1, 1, "search_menu", "检索"), tool(2, 1, "search_menu"), model(3, 2, "compromise", "给折中"), proposal(4, 2, 1), judge(5, 2, 1, true, [], true)];
    const exact = deriveAgentWorkflow(trace, false, result("exact"), "");
    expect(exact.state).toBe("exact");
    expect(exact.badge).toBe("确切方案");
    expect(exact.stages.every((s) => s.state === "done")).toBe(true);
    expect(exact.stages.find((s) => s.id === "verify")?.detail).toContain("全部要求满足");
    expect(exact.stages.find((s) => s.id === "deliver")?.detail).toContain("可上桌");

    const partial = deriveAgentWorkflow(trace, false, result("partial", 1750), "");
    expect(partial.state).toBe("partial");
    expect(partial.badge).toBe("折中参考");
    expect(partial.stages.find((s) => s.id === "verify")?.detail).toContain("来源核验通过");
    expect(partial.stages.find((s) => s.id === "verify")?.detail).toContain("折中");
    expect(partial.stages.find((s) => s.id === "deliver")?.detail).toContain("取舍与风险已披露");
  });

  it("marks final failures instead of leaving a frozen active spinner", () => {
    const failed = deriveAgentWorkflow([status(0, "thinking", "理解"), model(1, 1, "search_menu", "检索"), tool(2, 1, "search_menu"), model(3, 2, "final", "提交"), proposal(4, 2, 1), judge(5, 2, 1, false, [{ code: "OVER_BUDGET", message: "超预算" }])], false, null, "AI 提交了 3 次方案仍未通过法官校验：超预算");
    expect(failed.state).toBe("failed");
    expect(failed.badge).toBe("本次未完成");
    expect(failed.stages.find((s) => s.id === "verify")?.state).toBe("error");
    expect(failed.stages.find((s) => s.id === "verify")?.detail).toContain("未通过");
    expect(failed.stages.find((s) => s.id === "deliver")?.state).toBe("error");
    expect(failed.stages.some((s) => s.state === "active")).toBe(false);
  });
});
