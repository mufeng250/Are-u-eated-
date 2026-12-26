"use client";

import { BowlLoader } from "./meal-motion";
import { Check, LoaderCircle, ShieldCheck, Sparkles, X } from "lucide-react";
import type { AgentResult, AgentTraceEvent } from "@/lib/agent/types";
import { deriveAgentWorkflow, type WorkflowStageState } from "@/lib/agent/workflow";

function StageIcon({ state, index }: { state: WorkflowStageState; index: number }) {
  if (state === "done") return <Check size={14} />;
  if (state === "active") return <LoaderCircle size={14} className="spin" />;
  if (state === "warn") return <Sparkles size={14} />;
  if (state === "error") return <X size={14} />;
  return <span>{index}</span>;
}

export default function AgentWorkflow({ trace, busy, result, error }: { trace: AgentTraceEvent[]; busy: boolean; result: AgentResult | null; error: string }) {
  const view = deriveAgentWorkflow(trace, busy, result, error);
  const badgeIcon = view.state === "working" ? null : view.state === "failed" ? <X size={12} /> : view.state === "idle" ? <Sparkles size={12} /> : <ShieldCheck size={12} />;
  return (
    <section className={`agent-workflow state-${view.state}`} aria-label="推荐进度">
      <div className="agent-workflow-head">
        <div className="workflow-heading">
          {busy && <BowlLoader />}
          <h2>{busy ? "正在推荐" : "推荐记录"}</h2>
        </div>
        <span className={`agent-workflow-badge ${view.state}`}>{badgeIcon}{view.badge}</span>
      </div>
      <ol className="agent-workflow-steps">
        {view.stages.map((stage) => (
          <li key={stage.id} className={`wf-step wf-${stage.id} ${stage.state}`} aria-current={stage.state === "active" ? "step" : undefined}>
            <span className="wf-step-icon"><StageIcon state={stage.state} index={stage.index} /></span>
            <div>
              <b>{stage.label}</b>
              <small title={stage.detail}>{stage.detail}</small>
            </div>
          </li>
        ))}
      </ol>
      <div className="agent-workflow-meta">
        <span>模型调用 <b>{view.counts.models}</b> 次</span>
        <span>工具调用 <b>{view.counts.tools}</b> 次</span>
        <span>提交方案 <b>{view.counts.proposals}</b> 版</span>
        <span>条件核验 <b>{view.counts.judges}</b> 次</span>
        <small>{view.state === "idle" ? "提交需求后，这里会按真实执行顺序逐步点亮。" : view.state === "working" ? "" : view.state === "failed" ? "本次没有产出可用方案，可展开明细查看原因。" : view.state === "partial" ? "折中参考未完全满足原要求，下方已列明取舍。" : "已完成核对。"}</small>
      </div>
    </section>
  );
}
