"use client";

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
  const badgeIcon = view.state === "working" ? <LoaderCircle size={12} className="spin" /> : view.state === "failed" ? <X size={12} /> : view.state === "idle" ? <Sparkles size={12} /> : <ShieldCheck size={12} />;
  return (
    <section className={`agent-workflow state-${view.state}`} aria-label="Agent 工作流可视化">
      <div className="agent-workflow-head">
        <div>
          <p className="detail-kicker">HOW YOUR MEAL IS PLANNED</p>
          <h2>Agent 工作流</h2>
          <p>不是预演的进度条：每一步都由本次真实轨迹驱动。点击下方明细可查看每一次工具调用与法官意见。</p>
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
        <span>法官核验 <b>{view.counts.judges}</b> 次</span>
        <small>{view.state === "idle" ? "提交需求后，这里会按真实执行顺序逐步点亮。" : view.state === "working" ? "AI 正在工作，进展实时更新。" : view.state === "failed" ? "本次没有产出可用方案，可展开明细查看原因。" : view.state === "partial" ? "折中参考未完全满足原要求，下方已列明取舍。" : "全部要求已通过严格核验。"}</small>
      </div>
    </section>
  );
}
