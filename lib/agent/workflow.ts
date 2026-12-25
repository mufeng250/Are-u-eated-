import type { AgentResult, AgentTraceEvent } from "./types";

export type WorkflowStageState = "done" | "active" | "warn" | "error" | "idle";
export type WorkflowStageId = "understand" | "research" | "plan" | "verify" | "deliver";
export type WorkflowStage = { id: WorkflowStageId; index: number; label: string; state: WorkflowStageState; detail: string };
export type AgentWorkflowView = {
  state: "idle" | "working" | "exact" | "partial" | "failed";
  badge: string;
  stages: WorkflowStage[];
  counts: { models: number; tools: number; proposals: number; judges: number };
};

function shortNote(note: string | undefined, fallback: string) {
  const text = (note ?? "").trim();
  if (!text) return fallback;
  return text.length > 28 ? `${text.slice(0, 28)}…` : text;
}

/**
 * Pure, trace-driven visualization model. It never invents progress: every
 * state below is derived from actual SSE trace events, busy, result or error.
 */
export function deriveAgentWorkflow(trace: AgentTraceEvent[], busy: boolean, result: AgentResult | null, error: string): AgentWorkflowView {
  const models = trace.filter((e): e is Extract<AgentTraceEvent, { type: "model" }> => e.type === "model");
  const tools = trace.filter((e): e is Extract<AgentTraceEvent, { type: "tool" }> => e.type === "tool");
  const proposals = trace.filter((e) => e.type === "proposal");
  const judges = trace.filter((e): e is Extract<AgentTraceEvent, { type: "judge" }> => e.type === "judge");
  const lastModel = models.at(-1);
  const lastJudge = judges.at(-1);
  const toolCalls = {
    list_tags: tools.filter((e) => e.tool === "list_tags").length,
    search_menu: tools.filter((e) => e.tool === "search_menu").length,
    get_dish: tools.filter((e) => e.tool === "get_dish").length,
  };
  const started = models.length > 0 || tools.length > 0 || proposals.length > 0 || judges.length > 0;
  const hasValidPlan = proposals.length > 0;
  const failed = !busy && !!error && !result;
  const passed = !!result || !!lastJudge?.pass;

  let understandState: WorkflowStageState = "idle";
  if (started || result) understandState = "done";
  else if (busy) understandState = "active";
  else if (failed) understandState = "error";

  let researchState: WorkflowStageState = "idle";
  let researchDetail = "按需查标签、菜单与证据卡";
  if (busy && lastJudge && !lastJudge.pass) {
    researchState = "active";
    researchDetail = "按法官意见复核证据 / 修订中";
  } else if (hasValidPlan || result) {
    researchState = "done";
    researchDetail = tools.length
      ? `查标签 ${toolCalls.list_tags} · 检索 ${toolCalls.search_menu} · 详情 ${toolCalls.get_dish}`
      : "已基于卡片证据直接决策";
  } else if (busy && started) {
    researchState = "active";
    if (lastModel?.action === "list_tags" || lastModel?.action === "search_menu" || lastModel?.action === "get_dish") researchDetail = shortNote(lastModel.note, "AI 正在调工具取证");
    else researchDetail = "AI 正在决定下一步";
  } else if (failed && started) {
    // It may have done research but failed before producing any proposal.
    researchState = "done";
    researchDetail = tools.length ? `查标签 ${toolCalls.list_tags} · 检索 ${toolCalls.search_menu} · 详情 ${toolCalls.get_dish}` : "已开始规划但未取得可用方案";
  }

  let planState: WorkflowStageState = "idle";
  let planDetail = "拟提交确切方案；不足时交折中方案";
  if (hasValidPlan || result) {
    planState = "done";
    planDetail = proposals.length > 1 ? `已形成 ${proposals.length} 版方案` : "已形成方案";
  } else if (busy && lastModel && (lastModel.action === "final" || lastModel.action === "final_plans" || lastModel.action === "compromise")) {
    planState = "active";
    planDetail = "正在整理方案…";
  } else if (failed && started) {
    planState = "error";
    planDetail = models.some((m) => m.action === "cannot_satisfy") ? "没有给出可执行替代" : "未形成可用方案";
  }

  const hasPartialPlan = result?.satisfaction === "partial" || !!result?.plans?.some((plan) => plan.satisfaction === "partial");
  const hasExactPlan = result?.satisfaction === "exact" || !!result?.plans?.some((plan) => plan.satisfaction === "exact");
  let verifyState: WorkflowStageState = "idle";
  let verifyDetail = "确切方案严格核验；折中只核来源";
  if (result) {
    verifyState = "done";
    verifyDetail = hasPartialPlan && !hasExactPlan ? `第 ${Math.max(1, judges.length)} 次来源核验通过 · 折中` : hasPartialPlan && hasExactPlan ? `已逐套核验 ${result.plans?.length ?? 1} 套 · 含折中参考` : `第 ${judges.length} 次核验通过 · 全部要求满足`;
  } else if (lastJudge) {
    const codes = [...new Set(lastJudge.violations.map((v) => v.code))].slice(0, 2).join(" / ");
    if (lastJudge.pass) {
      verifyState = "done";
      verifyDetail = `第 ${judges.length} 次核验通过`;
    } else if (busy) {
      verifyState = "warn";
      verifyDetail = `第 ${judges.length} 次退回${codes ? ` · ${codes}` : ""} · 修订中`;
    } else {
      verifyState = "error";
      verifyDetail = `第 ${judges.length} 次未通过${codes ? ` · ${codes}` : ""}`;
    }
  } else if (busy && hasValidPlan) {
    verifyState = "active";
    verifyDetail = passed ? "正在整理通过结果…" : "法官正在核对…";
  }

  let deliverState: WorkflowStageState = "idle";
  let deliverDetail = "等确切的答案，或明示取舍的替代";
  if (result) {
    deliverState = "done";
    deliverDetail = hasPartialPlan && !hasExactPlan ? "折中参考 · 取舍与风险已披露" : hasPartialPlan && hasExactPlan ? `给出 ${result.plans?.length ?? 1} 套方案 · 折中项已单独标明` : `确切方案${(result.plans?.length ?? 1) > 1 ? ` · 共 ${result.plans?.length} 套可选` : " · 可上桌"}`;
  } else if (busy && passed) {
    deliverState = "active";
    deliverDetail = "正在整理方案…";
  } else if (failed) {
    deliverState = "error";
    deliverDetail = "未产出可用方案";
  }

  const state: AgentWorkflowView["state"] = busy ? "working" : result ? (hasPartialPlan ? "partial" : "exact") : error ? "failed" : "idle";
  const multiplePlans = (result?.plans?.length ?? 0) > 1;
  const badge = busy ? "AI 工作中" : result ? (hasPartialPlan ? (multiplePlans ? "含折中参考" : "折中参考") : hasExactPlan ? `确切方案${multiplePlans ? ` · ${result.plans?.length}套` : ""}` : "已核验") : error ? "本次未完成" : "等待开始";
  return {
    state,
    badge,
    counts: {
      models: result?.stats.modelCalls ?? models.length,
      tools: result?.stats.toolCalls ?? tools.length,
      proposals: proposals.length,
      judges: result?.stats.judgeAttempts ?? judges.length,
    },
    stages: [
      { id: "understand", index: 1, label: "理解需求", state: understandState, detail: understandState === "done" ? "已提取预算、口味与忌口" : understandState === "active" ? "正在读你的预算与口味…" : understandState === "error" ? "未能完成需求理解" : "预算、口味、忌口、组成" },
      { id: "research", index: 2, label: "自主查证", state: researchState, detail: researchDetail },
      { id: "plan", index: 3, label: "规划方案", state: planState, detail: planDetail },
      { id: "verify", index: 4, label: "法官核验", state: verifyState, detail: verifyDetail },
      { id: "deliver", index: 5, label: "出餐建议", state: deliverState, detail: deliverDetail },
    ],
  };
}
