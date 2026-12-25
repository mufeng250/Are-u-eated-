import { AGENT_IDENTITY_PROMPT } from "./prompts";
import { citedTagsFor, judgeMembershipProposal, judgeProposal } from "./judge";
import { buildCompromiseDisclosure } from "./compromise";
import { buildBundlePlanCandidates, promptViewForCandidates, proposalForCandidate } from "./plan-candidates";
import { buildAgentToolContext, runAgentTool } from "./tools";
import {
  AGENT_MAX_REPAIRS,
  AGENT_MAX_STEPS,
  agentProposalSchema,
  rawAgentActionSchema,
  type AgentContext,
  type AgentLoopResult,
  type AgentPlanResult,
  type AgentPlanTier,
  type AgentProposal,
  type AgentResult,
  type AgentTraceEvent,
  type AgentStats,
  type JudgeViolation,
} from "./types";

type HistoryEntry =
  | { role: "assistant"; step: number; content: unknown }
  | { role: "assistant_invalid"; step: number; raw: string }
  | { role: "tool_observation"; step: number; tool: string; ok: boolean; observation: unknown }
  | { role: "judge"; step: number; attempt: number; pass: boolean; violations: JudgeViolation[] };

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function clip(value: unknown, limit = 120) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text || "").length > limit ? `${(text || "").slice(0, limit)}…` : text || "";
}

/**
 * M2 minimal, bounded Agent loop.
 *
 * The model chooses tools based on observations; a deterministic judge owns the
 * final hard verdict and can reject a proposal up to maxRepairs times with
 * actionable violations. No write tools are exposed.
 */
export async function runMealAgent(ctx: AgentContext): Promise<AgentLoopResult> {
  const maxSteps = Math.max(1, ctx.maxSteps ?? AGENT_MAX_STEPS);
  const maxRepairs = Math.max(0, ctx.maxRepairs ?? AGENT_MAX_REPAIRS);
  const fulfillment = ctx.fulfillment ?? "pickup";
  const trace: AgentTraceEvent[] = [];
  let seq = 0;
  const emit = (event: Record<string, unknown> & { type: AgentTraceEvent["type"] }) => {
    const full = { ...event, seq: ++seq } as unknown as AgentTraceEvent;
    trace.push(full);
    ctx.onTrace?.(full);
  };
  const toolCtx = buildAgentToolContext(ctx.menu, ctx.cards, ctx.constraints, ctx.recommendationType);
  const judgeCtx = {
    menu: ctx.menu,
    cards: ctx.cards,
    mode: ctx.mode,
    recommendationType: ctx.recommendationType,
    constraints: ctx.constraints,
    composition: ctx.composition,
  };
  // Deterministic tiered candidate factory: AI chooses/ranks among real bundles; judge still owns correctness.
  const planCandidates = ctx.recommendationType === "bundle" ? buildBundlePlanCandidates({ ctx, toolCtx }) : [];
  const visiblePlans = promptViewForCandidates(planCandidates, toolCtx.cardById);
  const planCandidateById = new Map(planCandidates.slice(0, visiblePlans.length).map(candidate => [candidate.id, candidate]));
  const PLAN_STOP_CODES = new Set(["INGREDIENTS_UNVERIFIED"]);
  let modelCalls = 0;
  let toolCalls = 0;
  let steps = 0;
  let judgeAttempts = 0;
  let judgeFailures = 0;
  let repairs = 0;
  let invalidActions = 0;
  let fallbackNudges = 0;
  let planRejections = 0;
  const history: HistoryEntry[] = [];
  const stats = (): AgentStats => ({ modelCalls, toolCalls, steps, judgeAttempts, repairs });
  const byCategory: Record<string, number> = {};
  for (const card of toolCtx.eligibleCards) byCategory[card.categoryLabel] = (byCategory[card.categoryLabel] ?? 0) + 1;
  const eligibleSnapshot = {
    total: toolCtx.eligibleCards.length,
    byVerifiedCategoryLabel: byCategory,
    verifiedCombos: toolCtx.eligibleCards.filter((card) => card.mealKind === "combo" && card.comboVerified).length,
  };
  const deliverable = ctx.recommendationType === "single"
    ? "single：优先用 final 提交 1–3 道不同的单品候选，每项 quantity=1，且每道都满足用户全部要求；不要凑套餐。若有要求无法满足（如配料未知/预算太紧），用 compromise 提交最接近的折中参考。"
    : `bundle：优先从 payload.planCandidates 的确定性候选里挑合适的方案，用 action="final_plans" 返回 {"planIds":["candidate:..."]}（按你的推荐顺序，最多3个不同ID）。候选已按 tier 排序：ready_combo 现成套餐最好（可能自带额外小品，如汉堡套餐带薯条）；same_store 同店散件可以；cross_store 跨店散件最差，只有前面不够时才选。每个候选项都带 name/category/spice/warnings：必须用菜名判断是否符合用户原话里的软偏好（例如“西餐/快餐”应优先汉堡、卷饼、炸鸡等，不要把奶香馒头+可乐当首选），同时检查过敏/忌口、辣度、预算。若合适的候选有2–3套，尽量按偏好选满3套不同方案；只有确实没有更多合适候选才少选，不要用不相关菜品凑数。系统只在你选的候选被法官拒绝时，按同档顺序补上合规 exact 候选，不会用便宜货覆盖你少选的软偏好判断。若 planCandidates 为空或没有合适候选：能自己用 final 提交确切方案就提交；确实只能折中时用 compromise 提交最接近的一套并明示取舍。`;

  const fail = (reason: "exhausted" | "invalid" | "clarify" | "cannot_satisfy", error: string): AgentLoopResult => ({
    ok: false,
    error,
    reason,
    trace: [...trace],
    stats: stats(),
  });

  function planFromProposal(input: {
    proposal: AgentProposal;
    verdict: ReturnType<typeof judgeProposal>;
    membershipOnly: boolean;
    tier: AgentPlanTier;
    id: string;
  }): AgentPlanResult {
    const { proposal, verdict, membershipOnly, tier, id } = input;
    const items = proposal.items.map((line) => {
      const card = toolCtx.cardById.get(line.dishId)!;
      return { card, imageUrl: ctx.menu.find((dish) => dish.id === card.dishId)?.image_url ?? null, quantity: line.quantity, citedTags: citedTagsFor(proposal, card) };
    });
    const stores = [...new Set(items.map(({ card }) => [card.canteen, card.location].filter(Boolean).join(" · ")))];
    const areas = [...new Set(items.map(({ card }) => `${card.canteen}|${(card.location || "").split(/[·｜|]/)[0].trim()}`))];
    return {
      id, rank: 1, tier, title: proposal.title, summary: proposal.summary, items,
      totalCents: ctx.recommendationType === "bundle" ? verdict.totalCents : null,
      budgetCents: ctx.constraints.budget === null ? null : Math.floor(ctx.constraints.budget * 100 + 0.000001),
      fulfillment, storeCount: stores.length, stores, areaCount: areas.length, areas,
      satisfaction: membershipOnly ? "partial" : "exact",
      advisories: membershipOnly ? verdict.advisories ?? [] : [],
      compromise: membershipOnly ? buildCompromiseDisclosure({
        proposal, constraints: ctx.constraints, recommendationType: ctx.recommendationType,
        composition: ctx.composition, advisories: verdict.advisories ?? [], menu: ctx.menu, verdict,
      }) : null,
      checks: verdict.checks,
    };
  }

  function resultFromPlans(plans: AgentPlanResult[]): AgentResult {
    const ordered = plans.map((plan, index) => ({ ...plan, rank: index + 1 }));
    const primary = ordered[0];
    return {
      status: "ok", mode: ctx.mode, recommendationType: ctx.recommendationType, fulfillment,
      title: primary.title, summary: primary.summary, items: primary.items,
      totalCents: primary.totalCents, budgetCents: primary.budgetCents,
      satisfaction: primary.satisfaction, advisories: primary.advisories, compromise: primary.compromise,
      plans: ordered, checks: primary.checks, trace: [...trace], stats: stats(),
    };
  }

  emit({
    type: "status",
    stage: "thinking",
    message: `AI 开始规划：已载入 ${toolCtx.eligibleCards.length} 道可规划菜品。已排除加料项、未核实套餐和已知食材冲突，AI 将结合菜单证据规划；可先查标签、看详情，再提交确切方案或折中方案。`,
  });

  for (let step = 1; step <= maxSteps; step++) {
    throwIfAborted(ctx.signal);
    steps = step;
    emit({ type: "status", stage: "thinking", message: `第 ${step}/${maxSteps} 步：AI 正在决定下一步动作…` });
    const userPayload = JSON.stringify({
      task: {
        mode: ctx.mode,
        recommendationType: ctx.recommendationType,
        fulfillment,
        userMessage: ctx.message,
        composition: ctx.composition,
        requestedConstraints: ctx.constraints,
        deliverable,
        eligibleSnapshot,
        note: `当前可规划菜池 ${toolCtx.eligibleCards.length} 道（按已核实分类分布见 eligibleSnapshot）。这个池子已排除已知食材冲突，配料不全仍需谨慎：你必须按 requestedConstraints 和用户原话自行选择。fulfillment=${fulfillment}：pickup 表示自提，优先同一食堂同一层/区域、少跑窗口；delivery 表示外卖，可跨店搭配，商品合计不含配送费。优先为完全满足条件的 final 取证；如果条件互相冲突或证据不足，不要只返回凑不齐，改用 compromise 交可执行折中方案。`,
      },
      userRules: ctx.userRules?.trim() ? ctx.userRules.trim() : null,
      personalHints: ctx.personalHints?.slice(0, 8) ?? [],
      planCandidates: ctx.recommendationType === "bundle" ? visiblePlans : null,
      remainingSteps: maxSteps - step + 1,
      remainingRepairs: Math.max(0, maxRepairs - judgeFailures),
      history: history.slice(-24),
    });
    const raw = await ctx.model(AGENT_IDENTITY_PROMPT, userPayload, ctx.signal);
    modelCalls++;
    throwIfAborted(ctx.signal);

    const parsedAction = rawAgentActionSchema.safeParse(raw);
    if (!parsedAction.success) {
      invalidActions++;
      const rawText = clip(raw, 400);
      const why = raw && typeof raw === "object" ? "JSON 缺少合法的 action/proposal 字段" : `模型返回的不是 JSON 对象：${rawText}`;
      emit({ type: "model", step, action: "invalid", note: why });
      history.push({ role: "assistant_invalid", step, raw: rawText });
      history.push({
        role: "tool_observation",
        step,
        tool: "protocol",
        ok: false,
        observation: { error: `${why}。请严格按协议每次只返回一个 JSON 对象：{"action":"list_tags|search_menu|get_dish|final",...}。` },
      });
      if (invalidActions > 2) {
        const error = `AI 连续 ${invalidActions} 次没有按协议返回动作（${why}）。`;
        emit({ type: "status", stage: "repair", message: error });
        return fail("invalid", error);
      }
      continue;
    }
    const action = parsedAction.data;
    const note = (action.note ?? "").trim().slice(0, 120);
    throwIfAborted(ctx.signal);

    if (action.action === "final_plans") {
      if (ctx.recommendationType !== "bundle") {
        emit({ type: "model", step, action: "invalid", note: "final_plans 只能用于套餐模式" });
        history.push({ role: "tool_observation", step, tool: "protocol", ok: false, observation: { error: "final_plans 只能用于 bundle 套餐模式；single 请直接 final 提交1–3道单品。" } });
        continue;
      }
      const ids = [...new Set(action.planIds ?? [])];
      const unknown = ids.filter((id) => !planCandidateById.has(id));
      if (!ids.length || unknown.length) {
        invalidActions++;
        const why = !ids.length ? "planIds 为空" : `包含候选外ID：${unknown.slice(0, 3).join("、")}`;
        emit({ type: "model", step, action: "invalid", note: `final_plans 无效：${why}` });
        history.push({ role: "assistant", step, content: { action: "final_plans", planIds: ids } });
        history.push({ role: "tool_observation", step, tool: "protocol", ok: false, observation: { error: `planIds 只能从 payload.planCandidates 的 id 里选，${why}。请重新返回最多3个不同候选ID。` } });
        if (invalidActions > 2) return fail("invalid", `AI 多次提交无效的多方案选择：${why}`);
        continue;
      }
      emit({ type: "model", step, action: "final_plans", note: note || `从候选中选 ${ids.length} 套方案` });
      type EvaluatedPlan = { candidate: (typeof planCandidates)[number]; proposal: AgentProposal; verdict: ReturnType<typeof judgeProposal>; membershipOnly: boolean };
      const chosenExact: EvaluatedPlan[] = [];
      const chosenPartial: EvaluatedPlan[] = [];
      const evaluated = new Set<string>();
      const rejectionNotes: string[] = [];
      for (const id of ids) {
        const candidate = planCandidateById.get(id)!;
        const proposal = proposalForCandidate(candidate, toolCtx);
        const strict = judgeProposal(proposal, judgeCtx);
        judgeAttempts++; evaluated.add(id);
        if (strict.pass) {
          emit({ type: "proposal", step, attempt: judgeAttempts, proposal });
          emit({ type: "judge", step, attempt: judgeAttempts, pass: true, checks: strict.checks, violations: [] });
          chosenExact.push({ candidate, proposal, verdict: strict, membershipOnly: false });
          history.push({ role: "judge", step, attempt: judgeAttempts, pass: true, violations: [] });
          continue;
        }
        // A name-safe candidate on unverified ingredient data can only be a disclosed partial plan, never exact.
        const membership = judgeMembershipProposal(proposal, judgeCtx);
        const codes = (membership.advisories ?? []).map((v) => v.code);
        const partialOnlyDueToUnverified = membership.pass && codes.length > 0 && codes.every((code) => PLAN_STOP_CODES.has(code));
        if (partialOnlyDueToUnverified) {
          emit({ type: "proposal", step, attempt: judgeAttempts, proposal });
          emit({ type: "judge", step, attempt: judgeAttempts, pass: true, membershipOnly: true, checks: membership.checks, violations: [], advisories: membership.advisories ?? [] });
          chosenPartial.push({ candidate, proposal, verdict: membership, membershipOnly: true });
          history.push({ role: "judge", step, attempt: judgeAttempts, pass: true, violations: [] });
        } else {
          const brief = strict.violations.slice(0, 3).map((v) => `${candidate.title}：${v.message}`).join("；");
          rejectionNotes.push(brief || `${candidate.title} 未通过严格核验`);
          emit({ type: "proposal", step, attempt: judgeAttempts, proposal });
          emit({ type: "judge", step, attempt: judgeAttempts, pass: false, checks: strict.checks, violations: strict.violations });
          history.push({ role: "judge", step, attempt: judgeAttempts, pass: false, violations: strict.violations });
        }
      }
      // Replace rejected slots only up to the number the AI actually chose to recommend.
      // If the model intentionally returned fewer (e.g. only one suitable Western meal), do not
      // override its soft-preference judgement with arbitrary cheap candidates.
      const autoExact: EvaluatedPlan[] = [];
      for (const candidate of planCandidates) {
        if (chosenExact.length + chosenPartial.length + autoExact.length >= Math.min(3, ids.length)) break;
        if (evaluated.has(candidate.id)) continue;
        const proposal = proposalForCandidate(candidate, toolCtx);
        const strict = judgeProposal(proposal, judgeCtx);
        judgeAttempts++; evaluated.add(candidate.id);
        if (!strict.pass) continue;
        autoExact.push({ candidate, proposal, verdict: strict, membershipOnly: false });
        emit({ type: "proposal", step, attempt: judgeAttempts, proposal });
        emit({ type: "judge", step, attempt: judgeAttempts, pass: true, checks: strict.checks, violations: [] });
        history.push({ role: "judge", step, attempt: judgeAttempts, pass: true, violations: [] });
      }
      const tierOrder: Record<string, number> = { ready_combo: 0, same_store: 1, cross_store: 2 };
      const exactSorted = [...chosenExact, ...autoExact].sort((a, b) => tierOrder[a.candidate.tier] - tierOrder[b.candidate.tier]);
      const finalPlans = [
        ...exactSorted.map((row) => ({ ...row, plan: planFromProposal({ ...row, tier: row.candidate.tier, id: row.candidate.id }) })),
        ...chosenPartial.map((row) => ({ ...row, plan: planFromProposal({ ...row, tier: row.candidate.tier, id: row.candidate.id }) })),
      ].slice(0, 3);
      if (!finalPlans.length) {
        planRejections++;
        const why = rejectionNotes.slice(0, 2).join("；") || "所选候选都不满足当前需求";
        history.push({ role: "assistant", step, content: { action: "final_plans", planIds: ids } });
        history.push({ role: "tool_observation", step, tool: "protocol", ok: false, observation: { error: `你选的候选都没有通过核验：${why}。请改选其他候选；若确实没有任何 exact，可用 compromise 明示一套折中方案。` } });
        if (planRejections > 2) return fail("exhausted", `多方案候选经核验后没有可给出的方案：${why}`);
        continue;
      }
      emit({ type: "status", stage: "done", message: `已核验 ${finalPlans.length} 套方案：${finalPlans.filter((row) => !row.membershipOnly).length} 套完全满足${finalPlans.some((row) => row.membershipOnly) ? `，${finalPlans.filter((row) => row.membershipOnly).length} 套折中参考（已标明原因和差别）` : ""}。` });
      return { ok: true, result: resultFromPlans(finalPlans.map((row) => row.plan)) };
    }

    if (action.action === "final" || action.action === "compromise") {
      const membershipOnly = action.action === "compromise";
      const parsedProposal = agentProposalSchema.safeParse(action.proposal);
      judgeAttempts++;
      if (!parsedProposal.success) {
        const detail = parsedProposal.error.issues
          .slice(0, 6)
          .map((issue) => `${issue.path.join(".") || "proposal"}：${issue.message}`)
          .join("；");
        const violations: JudgeViolation[] = [{ code: "PROPOSAL_SCHEMA", message: `方案格式有误：${detail}` }];
        emit({ type: "model", step, action: action.action, note: note || "提交方案（格式待修正）" });
        emit({ type: "judge", step, attempt: judgeAttempts, pass: false, checks: [], violations });
        history.push({ role: "assistant", step, content: { action: action.action, note, proposal: raw && typeof raw === "object" ? (raw as { proposal?: unknown }).proposal : null } });
        history.push({ role: "judge", step, attempt: judgeAttempts, pass: false, violations });
        judgeFailures++;
        if (judgeFailures > maxRepairs) return fail("invalid", `AI 提交的方案格式多次不正确：${detail}`);
        repairs++;
        emit({ type: "status", stage: "repair", message: `方案格式没过程序预检（第 ${judgeFailures} 次退回）：${clip(detail, 100)}。已退回给 AI 修正。` });
        continue;
      }

      const proposal = parsedProposal.data;
      emit({ type: "model", step, action: action.action, note: note || (membershipOnly ? "提交折中方案" : "提交方案") });
      emit({ type: "proposal", step, attempt: judgeAttempts, proposal });
      emit({
        type: "status",
        stage: "judging",
        message: membershipOnly
          ? "AI 提交了折中方案；正在核对菜单、价格、窗口及明确的忌口冲突，并标注取舍…"
          : "方案已提交，法官正在逐项核对菜单事实、预算、硬约束与引用证据…",
      });
      const verdict = membershipOnly ? judgeMembershipProposal(proposal, judgeCtx) : judgeProposal(proposal, judgeCtx);
      emit({
        type: "judge",
        step,
        attempt: judgeAttempts,
        pass: verdict.pass,
        checks: verdict.checks,
        violations: verdict.violations,
        ...(membershipOnly ? { membershipOnly: true, advisories: verdict.advisories ?? [] } : {}),
      });
      history.push({ role: "assistant", step, content: { action: action.action, note, proposal } });
      history.push({ role: "judge", step, attempt: judgeAttempts, pass: verdict.pass, violations: verdict.violations });

      if (verdict.pass) {
        const items = proposal.items.map((line) => {
          const card = toolCtx.cardById.get(line.dishId)!;
          return { card, imageUrl: ctx.menu.find((dish) => dish.id === card.dishId)?.image_url ?? null, quantity: line.quantity, citedTags: citedTagsFor(proposal, card) };
        });
        emit({
          type: "status",
          stage: "done",
          message: membershipOnly
            ? `折中方案来源核验通过：${items.length} 项菜品均来自当前菜单，共 ${ctx.recommendationType === "bundle" ? `¥${(verdict.totalCents / 100).toFixed(2).replace(/\.00$/, "")}` : "单品候选"}；未满足/待确认项将如实标注。`
            : `法官通过：${items.length} 项方案（${ctx.recommendationType === "bundle" ? `合计 ¥${(verdict.totalCents / 100).toFixed(2).replace(/\.00$/, "")}` : "单品候选"}）已核验。`,
        });
        const plan = planFromProposal({
          proposal, verdict, membershipOnly,
          tier: ctx.recommendationType === "single" ? "single" : "custom",
          id: `ai:${steps}:${judgeAttempts}`,
        });
        return { ok: true, result: resultFromPlans([plan]) };
      }

      judgeFailures++;
      const brief = verdict.violations.slice(0, 4).map((v) => v.message).join(" ");
      if (judgeFailures > maxRepairs) {
        const error = `AI 提交了 ${judgeAttempts} 次方案仍未通过法官校验：${brief}`;
        emit({ type: "status", stage: "repair", message: `已达到最大修订次数，法官仍拒绝：${clip(brief, 180)}` });
        return fail("exhausted", error);
      }
      repairs++;
      emit({
        type: "status",
        stage: "repair",
        message: `法官打回（第 ${judgeFailures} 次）：${clip(brief, 160)}。已把违规码退回给 AI，它将查证并修订。`,
      });
      continue;
    }

    if (action.action === "cannot_satisfy") {
      const why = note || "当前没有足够合规候选，无法在不违反硬约束的前提下完成。";
      emit({ type: "model", step, action: "cannot_satisfy", note: why });
      if (toolCtx.eligibleCards.length > 0 && fallbackNudges < 1) {
        fallbackNudges++;
        const reminder = "即使无法完全满足，也要给出替代方案：请用 action=compromise 提交至少一道来自当前菜池的具体菜品；若用户过敏/忌口而配料未核实，按菜名和可见材料保守避开可能含该食材的菜并注明风险；若预算不够，可少点几样保预算，或保留想要的组成并在 summary 说明总共需多少预算、需增加多少。不要直接放弃。";
        emit({ type: "status", stage: "repair", message: "AI 想直接说凑不齐；系统提醒它给出折中替代方案（来源仍由法官核验）。" });
        history.push({ role: "assistant", step, content: { action: "cannot_satisfy", note: why } });
        history.push({ role: "tool_observation", step, tool: "protocol", ok: false, observation: { error: reminder } });
        continue;
      }
      emit({ type: "status", stage: "done", message: `AI 如实说明凑不齐：${why}` });
      return fail("cannot_satisfy", `无法在不违反硬约束的前提下完成：${why}`);
    }

    emit({ type: "model", step, action: action.action, note: note || `调用 ${action.action}` });
    const execution = runAgentTool(action.action, action.arguments, toolCtx);
    toolCalls++;
    emit({
      type: "tool",
      step,
      tool: action.action,
      arguments: execution.arguments,
      ok: execution.ok,
      summary: execution.summary,
      data: execution.observation,
    });
    history.push({ role: "assistant", step, content: { action: action.action, note, arguments: action.arguments ?? {} } });
    history.push({ role: "tool_observation", step, tool: action.action, ok: execution.ok, observation: execution.observation });
  }

  const error = `AI 用完了 ${maxSteps} 步仍未提交最终方案；法官没有收到可裁决的完整方案。`;
  emit({ type: "status", stage: "repair", message: error });
  return fail("exhausted", error);
}
