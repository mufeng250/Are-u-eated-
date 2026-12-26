"use client";
import { MealHeading, BowlLoader, mealScrollBehavior } from "./meal-motion";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUp, Check, ChevronDown, Leaf, LoaderCircle, MapPin, Minus, Plus, RotateCcw, Search, ShieldCheck, ShoppingBag, Sparkles, Wallet, X } from "lucide-react";
import "./agent-planner.css";
import AppSidebar, { SidebarToggle, useSidebar } from "./app-sidebar";
import AgentWorkflow from "./agent-workflow";
import AgentPlanCards from "./agent-plan-cards";
import DishImageSearch from "./dish-image-search";
import PersonalizedPicks from "./personalized-picks";
import FilterDropdown from "./filter-dropdown";
import { useCart } from "./cart-provider";
import { useViewer } from "./user-provider";
import { useVoiceInput, VoiceButton, VoiceStatus } from "./voice-input";
import {
  categoryLabels,
  compositionLabel,
  defaultComposition,
  mealCategories,
  type Composition,
  type MealCategory,
} from "@/lib/meal-types";
import type { AgentResult, AgentTraceEvent, JudgeCheck, JudgeViolation } from "@/lib/agent/types";
import { navTargetsForItems } from "@/lib/campus-graph";
import { defaultConstraints, type Constraints } from "@/lib/types";

const TOOL_LABELS: Record<string, string> = {
  list_tags: "查看标签库",
  search_menu: "检索菜品证据卡",
  get_dish: "查看完整证据卡",
};

const ACTION_LABELS: Record<string, string> = {
  list_tags: "查标签库",
  search_menu: "检索候选",
  get_dish: "看证据卡",
  final: "提交方案",
  compromise: "提交折中替代方案",
  cannot_satisfy: "如实说明凑不齐",
  invalid: "格式异常",
};

const EXAMPLES: Record<"single" | "bundle", string[]> = {
  single: ["15元左右，想吃点热乎的，不要面", "预算20以内，不辣，想吃得顶饱一点", "想喝点甜的，十块左右，别太腻"],
  bundle: ["20元以内，不辣，想吃饭配一杯喝的", "25元左右，一份主食一份饮料，想换换口味", "18元以内，一份主食加一份小吃，不要辣"],
};

function yuan(cents: number | null) {
  if (cents === null) return "—";
  return `¥${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;
}

function CheckList({ checks }: { checks: JudgeCheck[] }) {
  if (!checks.length) return null;
  return (
    <div className="agent-checks">
      {checks.map((check) => (
        <span key={check.id} className={`agent-check ${check.pass ? "pass" : "fail"}`}>
          {check.pass ? <Check size={12} /> : <X size={12} />}
          {check.label}
        </span>
      ))}
    </div>
  );
}

function ViolationList({ violations, advisory = false }: { violations: JudgeViolation[]; advisory?: boolean }) {
  if (!violations.length) return null;
  return (
    <ul className={`agent-violations${advisory ? " advisory" : ""}`}>
      {violations.map((violation, index) => (
        <li key={`${violation.code}-${index}`}>
          <code>{violation.code}</code>
          <span>{violation.message}</span>
        </li>
      ))}
    </ul>
  );
}

function TraceRow({ event }: { event: AgentTraceEvent }) {
  if (event.type === "status") {
    return (
      <li className={`agent-trace-row status ${event.stage}`}>
        <span className="agent-trace-icon">{event.stage === "done" ? <Check size={14} /> : <Sparkles size={14} />}</span>
        <div><p>{event.message}</p></div>
      </li>
    );
  }
  if (event.type === "model") {
    return (
      <li className={`agent-trace-row model ${event.action === "invalid" ? "bad" : ""}`}>
        <span className="agent-trace-icon"><Sparkles size={14} /></span>
        <div>
          <p><b>AI 决定：{ACTION_LABELS[event.action] ?? event.action}</b>{event.note ? ` — ${event.note}` : ""}</p>
        </div>
      </li>
    );
  }
  if (event.type === "tool") {
    return (
      <li className={`agent-trace-row tool ${event.ok ? "" : "bad"}`}>
        <span className="agent-trace-icon">{event.tool === "search_menu" ? <Search size={14} /> : <Sparkles size={14} />}</span>
        <div>
          <p><b>调用工具 · {TOOL_LABELS[event.tool] ?? event.tool}</b>：{event.summary}</p>
          <details className="agent-trace-details">
            <summary>查看这一步的输入与返回</summary>
            <pre>{JSON.stringify({ arguments: event.arguments, observation: event.data }, null, 2)}</pre>
          </details>
        </div>
      </li>
    );
  }
  if (event.type === "proposal") {
    return (
      <li className="agent-trace-row proposal">
        <span className="agent-trace-icon"><Sparkles size={14} /></span>
        <div>
          <p><b>提交方案（第 {event.attempt} 次）</b>：{event.proposal.title} · {event.proposal.items.length} 项</p>
          <p className="agent-trace-sub">“{event.proposal.summary || "（无补充说明）"}”</p>
        </div>
      </li>
    );
  }
  return (
    <li className={`agent-trace-row judge ${event.pass ? "pass" : "fail"}${event.membershipOnly ? " membership" : ""}`}>
      <span className="agent-trace-icon">{event.pass ? <ShieldCheck size={15} /> : <X size={15} />}</span>
      <div>
        <p><b>条件核验（第 {event.attempt} 次）：{event.pass ? (event.membershipOnly ? "菜单来源核验通过（折中方案，不判预算/过敏/组成）" : "通过") : "驳回，退回修订"}</b></p>
        <CheckList checks={event.checks} />
        <ViolationList violations={event.violations} />
        {event.membershipOnly && event.pass && <ViolationList violations={event.advisories ?? []} advisory />}
      </div>
    </li>
  );
}

export default function AgentPlanner() {
  const { setMode: setCartMode } = useCart();
  const { agentReturn, user, ready: viewerReady, aiSettings, aiReady, openLogin, openApi, setAiBusy } = useViewer();
  const sidebar = useSidebar();
  const router = useRouter();
  const [mode, setMode] = useState<"live" | "demo">("live");
  useEffect(() => setCartMode(mode), [mode, setCartMode]);
  const [recommendationType, setRecommendationType] = useState<"single" | "bundle">("bundle");
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [composition, setComposition] = useState<Composition>({ ...defaultComposition });
  const [constraints, setConstraints] = useState<Constraints>({ ...defaultConstraints });
  const [canteens, setCanteens] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [avoidText, setAvoidText] = useState("");
  const [allergyText, setAllergyText] = useState("");
  const [message, setMessage] = useState("");
  const [rules, setRules] = useState("");
  const [rulesSaved, setRulesSaved] = useState("");
  const [rulesNotice, setRulesNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [visionBusy, setVisionBusy] = useState(false);
  const voice = useVoiceInput(message, setMessage, `${mode}:${user?.id ?? "guest"}`, busy || visionBusy);
  const [error, setError] = useState("");
  const [trace, setTrace] = useState<AgentTraceEvent[]>([]);
  const [result, setResult] = useState<AgentResult | null>(null);
  const [traceOpen, setTraceOpen] = useState(false);
  // Deliberately page-memory only: never persist to localStorage/sessionStorage.
  // Once real work starts, keep the workflow visible until this page is exited/reloaded.
  const [hasWorkedOnThisPage, setHasWorkedOnThisPage] = useState(false);
  const [scrollToWorkflowRequest, setScrollToWorkflowRequest] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const [examplesOpen, setExamplesOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const workflowAnchorRef = useRef<HTMLDivElement | null>(null);
  const rulesKey = user ? `campus-bites:agent-rules:v1:${user.id}` : "";

  useEffect(() => {
    if (!rulesKey) { setRules(""); setRulesSaved(""); return; }
    const stored = localStorage.getItem(rulesKey) || "";
    setRules(stored); setRulesSaved(stored); setRulesNotice("");
  }, [rulesKey]);
  const previousOwner = useRef(user?.id);
  useEffect(() => {
    if (previousOwner.current && previousOwner.current !== user?.id) {
      abortRef.current?.abort();
      setBusy(false); setMessage(""); setResult(null); setTrace([]); setError("");
      setConstraints({ ...defaultConstraints }); setAvoidText(""); setAllergyText("");
    }
    previousOwner.current = user?.id;
    const view = agentReturn.current;
    agentReturn.current = null;
    if (!view || view.owner !== user?.id || new URLSearchParams(window.location.search).has("new")) return;
    setMode(view.result.mode); setFulfillment(view.result.fulfillment);
    setComposition(view.composition); setRecommendationType(view.recommendationType);
    setConstraints(view.constraints); setMessage(view.message);
    setAvoidText(view.avoidText); setAllergyText(view.allergyText);
    setResult(view.result); setTrace(view.result.trace); setHasWorkedOnThisPage(true);
    const frame = requestAnimationFrame(() => window.scrollTo(0, view.scroll));
    return () => cancelAnimationFrame(frame);
  }, [user?.id, agentReturn]);

  function rememberResult() {
    if (result && user) agentReturn.current = {
      owner: user.id, result, composition, recommendationType, constraints,
      message, avoidText, allergyText, scroll: window.scrollY,
    };
  }

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => () => { setAiBusy(false); }, [setAiBusy]);
  useEffect(() => { setAiBusy(busy); return () => setAiBusy(false); }, [busy, setAiBusy]);
  useEffect(() => { setTraceOpen(!busy && !!error); }, [busy, error]);
  useEffect(() => {
    if (!scrollToWorkflowRequest) return;
    // Runs after the first idle->working render has swapped picks for the workflow.
    const frame = window.requestAnimationFrame(() => {
      workflowAnchorRef.current?.scrollIntoView({ behavior: mealScrollBehavior(), block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollToWorkflowRequest]);
  useEffect(() => {
    let active = true;
    fetch(`/api/menu?mode=${mode}&meta=1`, { cache: "no-store" })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("menu unavailable")))
      .then((data) => {
        if (!active) return;
        const names: string[] = Array.isArray(data.canteens)
          ? data.canteens
          : [...new Set((data.items ?? []).map((item: { canteen?: string }) => item.canteen).filter((name: string | undefined): name is string => !!name))];
        setCanteens(names);
      })
      .catch(() => { if (active) setCanteens([]); });
    return () => { active = false; };
  }, [mode]);

  const configured = !!user && aiSettings?.configured === true;
  const anyBusy = busy || visionBusy;
  const modeLabel = mode === "live" ? "校园真实菜单" : "网络历史示例";
  const compositionTotal = useMemo(() => Object.values(composition).reduce((a, b) => a + b, 0), [composition]);
  const partial = result?.satisfaction === "partial";
  const budgetOverCents = result && partial && result.totalCents !== null && result.budgetCents !== null ? result.totalCents - result.budgetCents : 0;
  const activeCount = constraints.avoid.length + constraints.allergies.length + constraints.exclude.length;
  const routeTargets = result && result.fulfillment === "pickup" ? navTargetsForItems(result.items.map((item) => item.card)) : [];

  function changeCount(key: MealCategory, delta: number) {
    if (busy) return;
    setError(""); setTrace([]); setResult(null);
    setComposition((old) => {
      const next = { ...old, [key]: Math.max(0, Math.min(6, old[key] + delta)) };
      const total = Object.values(next).reduce((a, b) => a + b, 0);
      return total < 1 || total > 6 ? old : next;
    });
  }

  function saveRules() {
    if (!rulesKey) { openLogin(); return; }
    localStorage.setItem(rulesKey, rules.trim());
    setRulesSaved(rules.trim());
    setRulesNotice("已保存到当前浏览器里的这个账号。它只影响软偏好，不能改硬约束或权限。");
  }

  function stopRun() {
    abortRef.current?.abort();
    setBusy(false);
    setError("已停止本次规划，保留已经发生的轨迹。");
  }

  function resetAll() {
    voice.cancel();
    abortRef.current?.abort();
    setBusy(false); setError(""); setTrace([]); setResult(null); setTraceOpen(false);
    setHasWorkedOnThisPage(false);
    setMessage(""); setConstraints({ ...defaultConstraints });
    setAvoidText(""); setAllergyText(""); setFiltersOpen(false);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  function editConstraints(patch: Partial<Constraints>) {
    if (busy) return;
    setConstraints((old) => ({ ...old, ...patch }));
    setError(""); setTrace([]); setResult(null);
  }

  function resetFilters() {
    if (busy) return;
    setConstraints({ ...defaultConstraints });
    setAvoidText(""); setAllergyText(""); setFiltersOpen(false);
    setError(""); setTrace([]); setResult(null);
  }

  function changeMode(next: "live" | "demo") {
    if (anyBusy || next === mode) return;
    voice.cancel();
    setMode(next);
    setError(""); setTrace([]); setResult(null); setTraceOpen(false);
    setConstraints({ ...defaultConstraints }); setAvoidText(""); setAllergyText("");
    setFiltersOpen(false); setMessage("");
  }

  function navigateFromSidebar(tab: "today" | "favorites" | "history") {
    sidebar.closeMobile();
    if (tab === "today") {
      resetAll();
      window.scrollTo({ top: 0, behavior: mealScrollBehavior() });
    } else {
      router.push(`/classic?restore=1&tab=${tab}`);
    }
  }

  async function run(override?: string) {
    if (anyBusy || voice.active) return;
    const text = (override ?? message).trim();
    if (!text) { setError("先说说这一餐想怎么吃，例如「20元以内，不辣，想吃饭配一杯喝的」。"); return; }
    if (!viewerReady || !aiReady) { setError("正在读取账号和 API 配置，请稍等一秒再试。"); return; }
    if (!user) { openLogin(); return; }
    if (!configured) { openApi(); return; }
    setHasWorkedOnThisPage(true);
    setScrollToWorkflowRequest((n) => n + 1);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true); setError(""); setTrace([]); setResult(null);
    try {
      const response = await fetch("/api/agent/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ mode, message: text, recommendationType, fulfillment, composition, constraints, rules: rules.trim() }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) openLogin();
      if (response.status === 428) openApi();
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "AI 规划请求失败，请重试。");
      }
      if (!response.body) throw new Error("浏览器没有收到可读取的进度流。");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamError = "";
      let receivedResult = false;
      const handleBlock = (block: string) => {
        let event = "";
        let data = "";
        for (const rawLine of block.split("\n")) {
          const line = rawLine.trimEnd();
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trimStart();
        }
        if (!event || !data) return;
        let payload: unknown;
        try { payload = JSON.parse(data); } catch { return; }
        if (event === "trace") setTrace((old) => [...old, payload as AgentTraceEvent]);
        else if (event === "result") { receivedResult = true; setResult(payload as AgentResult); }
        else if (event === "error") streamError = (payload as { message?: string }).message || "AI 规划没有完成。";
      };
      while (true) {
        const { value, done } = await reader.read();
        if (controller.signal.aborted) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let index = buffer.indexOf("\n\n");
        while (index >= 0) {
          handleBlock(buffer.slice(0, index));
          buffer = buffer.slice(index + 2);
          index = buffer.indexOf("\n\n");
        }
      }
      if (buffer.trim()) handleBlock(buffer);
      if (streamError) setError(streamError);
      else if (!receivedResult) setError("连接已结束，但没有收到最终方案，请重试。");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "AI 规划请求失败，请重试。");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div className={sidebar.shellClass}>
      <AppSidebar
        sidebar={sidebar}
        active="today"
        busy={anyBusy}
        onNavigate={navigateFromSidebar}
        onNewMeal={() => { resetAll(); window.scrollTo({ top: 0, behavior: mealScrollBehavior() }); }}
      />
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <SidebarToggle sidebar={sidebar} />
            <span className="desktop-eyebrow">AI 推荐</span>
            <span className="mobile-brand">今天吃什么</span>
          </div>
          <div className="topbar-right">
            <span className="campus-location"><MapPin size={14} />{mode === "demo" ? "网络示例" : "校园菜单"}</span>
            <button
              type="button"
              className={`mode-button ${mode === "demo" ? "mode-active" : ""}`}
              disabled={anyBusy}
              onClick={() => changeMode(mode === "live" ? "demo" : "live")}
              title={`${modeLabel}（点击切换数据源）`}
            >
              {mode === "demo" ? <><span className="mode-dot" />示例演示中<X size={12} /></> : <><Sparkles size={13} />体验示例</>}
            </button>
          </div>
        </header>
        <main>
          <div className={`today-page agent-home ${result ? "has-result" : ""}`}>
            <MealHeading />

            <section className="composer-section" aria-label="AI 点餐规划">
              {mode === "demo" && (
                <div className="demo-notice">
                  <Sparkles size={15} />
                  <span><strong>网络历史示例</strong> · 历史价格仅供演示，实际售价以窗口为准。</span>
                </div>
              )}
              <form
                className={`composer agent-home-composer ${busy ? "composer-busy" : ""}`}
                onSubmit={(event) => { event.preventDefault(); void run(); }}
                aria-busy={busy}
              >
                <label className="sr-only" htmlFor="agent-message">描述这一餐想怎么吃</label>
                <div className="prompt-field"
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setExamplesOpen(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && examplesOpen) {
                      event.stopPropagation();
                      inputRef.current?.focus({ preventScroll: true });
                      setExamplesOpen(false);
                    }
                  }}
                >
                  <textarea
                    id="agent-message"
                    onFocus={() => setExamplesOpen(true)}
                    onClick={() => setExamplesOpen(true)}
                    ref={inputRef}
                    rows={3}
                    maxLength={1000}
                    value={voice.value}
                    readOnly={voice.active}
                    onChange={(event) => { setExamplesOpen(false); setMessage(event.target.value); }}
                    onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void run(); } }}
                    disabled={busy}
                    placeholder={recommendationType === "bundle" ? "比如，20 元内，米饭配饮料，不辣" : "比如，15 元左右，想吃点热的"}
                  />
                  {examplesOpen && !anyBusy && !voice.active && (
                    <div className="agent-examples" role="group" aria-label="示例需求">
                      {EXAMPLES[recommendationType].map((example) => (
                        <button type="button" key={example}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => {
                            setMessage(example);
                            setError("");
                            inputRef.current?.focus({ preventScroll: true });
                            setExamplesOpen(false);
                          }}>{example}</button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="composer-bottom">
                  {!viewerReady || !aiReady ? (
                    <span className="composer-wait" role="status"><BowlLoader />正在读取账号设置…</span>
                  ) : (
                    <span className="composer-hint">
                      <Sparkles size={15} />
                      {busy ? "正在查找菜品…" : recommendationType === "bundle" ? "合计不含配送费" : "可填写预算和忌口"}
                    </span>
                  )}
                  <div className="composer-actions">
                    <VoiceButton voice={voice} disabled={anyBusy} />
                    <button type="submit" className="submit-button agent-home-submit" disabled={anyBusy || voice.active || !message.trim() || !viewerReady || !aiReady}>
                    {busy ? <><LoaderCircle size={17} className="spin" /><span>规划中…</span></> : <><span>{!user ? "登录后帮我决定" : !configured ? "配置 API 后帮我决定" : "帮我决定"}</span><ArrowUp size={17} /></>}
                    </button>
                  </div>
                </div>
                <VoiceStatus voice={voice} />
              </form>

              <div className="agent-home-tools">
                <div className="agent-type-switch" role="group" aria-label="推荐形式">
                  <button type="button" aria-pressed={recommendationType === "single"} className={recommendationType === "single" ? "active" : ""} title="1–3 道单品候选，每道单独满足要求" onClick={() => { if (busy || recommendationType === "single") return; setRecommendationType("single"); setError(""); setTrace([]); setResult(null); }} disabled={busy}>
                    <b>单品推荐</b><small>1–3 道候选</small>
                  </button>
                  <button type="button" aria-pressed={recommendationType === "bundle"} className={recommendationType === "bundle" ? "active" : ""} title="按所选组成搭配，条件不足时列出替代方案" onClick={() => { if (busy || recommendationType === "bundle") return; setRecommendationType("bundle"); setError(""); setTrace([]); setResult(null); }} disabled={busy}>
                    <b>套餐推荐</b><small>凑齐组成与预算</small>
                  </button>
                </div>
                {(busy || trace.length > 0 || result) && (
                  <button type="button" className="text-button agent-reset" onClick={busy ? stopRun : resetAll}>{busy ? <><X size={14} />停止</> : <><RotateCcw size={14} />清空重来</>}</button>
                )}
              </div>

              <fieldset className="filters agent-home-filters" disabled={busy}>
                <legend className="sr-only">取餐方式与筛选条件</legend>
                <div className="fulfillment-toggle" role="group" aria-label="取餐方式">
                  <button type="button" aria-pressed={fulfillment === "pickup"} className={fulfillment === "pickup" ? "on" : ""} onClick={() => { if (fulfillment === "pickup" || busy) return; setFulfillment("pickup"); setError(""); setTrace([]); setResult(null); }}>
                    <MapPin size={14} /> 自提
                  </button>
                  <button type="button" aria-pressed={fulfillment === "delivery"} className={fulfillment === "delivery" ? "on" : ""} onClick={() => { if (fulfillment === "delivery" || busy) return; setFulfillment("delivery"); setError(""); setTrace([]); setResult(null); }}>
                    <ShoppingBag size={14} /> 外卖
                  </button>
                </div>
                <FilterDropdown
                  label="每餐预算" icon={<Wallet size={15} />} disabled={busy}
                  value={constraints.budget === null ? "" : String(constraints.budget)}
                  onChange={(value) => editConstraints({ budget: value ? Number(value) : null })}
                  options={[
                    { value: "", label: "预算不限" },
                    ...[10, 15, 20, 25, 30, 40, 50, ...(constraints.budget !== null && ![10, 15, 20, 25, 30, 40, 50].includes(constraints.budget) ? [constraints.budget] : [])].sort((a, b) => a - b).map((value) => ({ value: String(value), label: `${value}元以内` })),
                  ]}
                />
                <FilterDropdown
                  label="口味" icon={<Leaf size={15} />} disabled={busy}
                  value={constraints.spice}
                  onChange={(value) => editConstraints({ spice: value as Constraints["spice"], allowUnknownSpice: false })}
                  options={[
                    { value: "any", label: "口味不限" },
                    { value: "none", label: "不辣" },
                    { value: "mild", label: "微辣" },
                    { value: "hot", label: "辣味" },
                  ]}
                />
                <button
                  className={`filter-select ${activeCount ? "selected" : ""}`}
                  type="button"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((open) => !open)}
                >
                  <ShieldCheck size={15} />
                  忌口与过敏
                  {activeCount > 0 && <span className="filter-count">{activeCount}</span>}
                  <ChevronDown size={12} />
                </button>
                <FilterDropdown
                  label="食堂" icon={<MapPin size={15} />} disabled={busy}
                  value={constraints.canteen || ""}
                  onChange={(value) => editConstraints({ canteen: value || null })}
                  options={[{ value: "", label: "全部食堂" }, ...canteens.map((name) => ({ value: name, label: name }))]}
                />
                <button className="reset-filters" type="button" aria-label="重置筛选条件" title="重置筛选条件" onClick={resetFilters}>
                  <RotateCcw size={14} /><span>重置筛选</span>
                </button>
              </fieldset>

              {filtersOpen && (
                <div className="diet-panel agent-home-diet">
                  <label>
                    不喜欢或不吃的食材
                    <input value={avoidText} disabled={busy} placeholder="例如：香菜、猪肉" onChange={(event) => { setAvoidText(event.target.value); editConstraints({ avoid: event.target.value.split(/[、，,\s]+/).filter(Boolean).slice(0, 15) }); }} />
                  </label>
                  <label>
                    明确过敏的食材
                    <input value={allergyText} disabled={busy} placeholder="例如：花生、鸡蛋" onChange={(event) => { setAllergyText(event.target.value); editConstraints({ allergies: event.target.value.split(/[、，,\s]+/).filter(Boolean).slice(0, 15) }); }} />
                  </label>
                  <p><ShieldCheck size={13} /> 过敏时 AI 会按菜名、可见材料保守避开可能含过敏原的菜；配料未核实会按折中参考提示风险，取餐前请向窗口确认交叉接触。</p>
                  {constraints.exclude.length > 0 && (
                    <button className="text-button" type="button" onClick={() => editConstraints({ exclude: [] })}>清除类别排除：{constraints.exclude.join("、")} <X size={12} /></button>
                  )}
                </div>
              )}
              {constraints.spice !== "any" && (
                <div className="spice-help agent-home-spice">
                  <p>辣度按菜名初标或菜单标注优先筛选；饮品不当作辣味；未知不会被说成不辣。</p>
                  <label><input type="checkbox" disabled={busy} checked={constraints.allowUnknownSpice === true} onChange={(event) => editConstraints({ allowUnknownSpice: event.target.checked })} />包含辣度待确认餐品（取餐前向窗口询问）</label>
                </div>
              )}

              <div className="composition-slide" inert={recommendationType !== "bundle"}>
                <div>
                    <div className="agent-composition">
                      <div className="agent-composition-head"><span>套餐组成</span><small>共 {compositionTotal} 份（可选 1–6 份）</small></div>
                      <div className="agent-composition-grid">
                        {mealCategories.map((key) => (
                          <div key={key} className={`agent-counter ${composition[key] > 0 ? "on" : ""}`}>
                            <span>{categoryLabels[key]}</span>
                            <div>
                              <button type="button" aria-label={`减少${categoryLabels[key]}`} onClick={() => changeCount(key, -1)} disabled={busy || composition[key] <= 0}><Minus size={13} /></button>
                              <b>{composition[key]}</b>
                              <button type="button" aria-label={`增加${categoryLabels[key]}`} onClick={() => changeCount(key, 1)} disabled={busy || compositionTotal >= 6}><Plus size={13} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                      <p className="agent-hint">{compositionLabel(composition)}。仅搭配已确认分类的菜品。</p>
                    </div>
                </div>
              </div>

              <DishImageSearch mode={mode} disabled={busy || voice.active} onBusyChange={setVisionBusy} />

              <details className="agent-rules">
                <summary><span><Sparkles size={14} /> 我的饭规</span><span className="agent-rules-state">{rulesNotice ? "已保存" : rules.trim() && rules.trim() !== rulesSaved ? "未保存" : rulesSaved ? "已载入" : "未填写"}</span></summary>
                <p className="agent-hint">口味偏好保存在当前浏览器。推荐时会优先遵守你设置的预算、辣度和过敏限制。</p>
                <textarea className="agent-rules-text" rows={5} maxLength={2000} value={rules} onChange={(event) => { setRules(event.target.value); setRulesNotice(""); }} disabled={busy} placeholder={"# 我的饭规\n- 喜欢热乎、有汤的，晚上不太想吃油炸\n- 愿意尝试没去过的窗口，但不想跑太远\n- 连续两天吃面会腻"} />
                <div className="agent-rules-actions">
                  <button type="button" className="text-button" onClick={() => { setRules("- 喜欢热乎、有汤的东西，晚上不太想吃油炸\n- 愿意尝试没去过的窗口，但别天天吃面\n- 想喝热汤"); setRulesNotice(""); }} disabled={busy}>填入示例</button>
                  <button type="button" className="primary-button" onClick={saveRules} disabled={busy}>保存饭规</button>
                </div>
              </details>

              {error && <p className="agent-error" role="alert"><X size={15} /> {error}</p>}

              <div className="agent-home-footnote">
                <span><ShieldCheck size={13} /> {mode === "demo" ? "网络历史示例" : "校园菜单"}</span>
                <span className="agent-home-account">
                  {!viewerReady ? "正在读取账号…" : !user ? (
                    <button type="button" className="agent-link-button" onClick={openLogin}>登录并配置自己的 API →</button>
                  ) : !aiReady ? "正在读取 API 配置…" : configured ? (
                    <span className="agent-ready"><Check size={12} /> {user.email || "已登录"} · 个人 API 已配置</span>
                  ) : (
                    <button type="button" className="agent-link-button warn" onClick={openApi}>已登录但未配个人 API · 去配置</button>
                  )}
                </span>
              </div>
            </section>

            <div ref={workflowAnchorRef} className="agent-workflow-anchor">
              {hasWorkedOnThisPage ? (
                <AgentWorkflow trace={trace} busy={busy} result={result} error={error} />
              ) : (
                <PersonalizedPicks mode={mode} constraints={constraints} onLeave={() => undefined} />
              )}
            </div>

            {trace.length > 0 && (
              <details className="agent-workflow-log" open={traceOpen} onToggle={(event) => { if (event.currentTarget.open !== traceOpen) setTraceOpen(event.currentTarget.open); }}>
                <summary>查看处理记录（{trace.length} 条）</summary>
                <ol className="agent-trace">{trace.map((event) => <TraceRow key={`${event.seq}-${event.type}`} event={event} />)}</ol>
              </details>
            )}

            {result && result.recommendationType === "bundle" && result.plans?.length ? (
              <AgentPlanCards result={result} onDish={rememberResult} />
            ) : result && (
              <section className="agent-result">
                <div className="agent-result-head">
                  <div>
                    <span className={`agent-result-badge${partial ? " partial" : ""}`}><ShieldCheck size={14} /> {partial ? "部分条件未满足" : "已核对菜单和条件"}</span>
                    <h2>{result.title}</h2>
                    {result.summary && <p>{result.summary}</p>}
                  </div>
                  <div className="agent-result-total">
                    {result.recommendationType === "bundle" ? (
                      <><small>整套合计</small><strong>{yuan(result.totalCents)}</strong>{result.budgetCents !== null && <small>预算 {yuan(result.budgetCents)}</small>}{budgetOverCents > 0 && <small className="agent-over-budget">比预算高 {yuan(budgetOverCents)} · 需加预算到约 {yuan(result.totalCents)}</small>}{partial && budgetOverCents <= 0 && <small>部分条件待确认</small>}</>
                    ) : (
                      <><small>单品候选</small><strong>{result.items.length} 道</strong><small>{partial ? "折中参考" : "每道均符合条件"}</small></>
                    )}
                  </div>
                </div>
                {partial && (
                  <div className="agent-compromise-panel" role="status">
                    <div className="agent-compromise-head">
                      <div>

                        <b>与需求的差异</b>
                      </div>
                      <small>以下由原需求、当前方案与核对结果生成。</small>
                    </div>
                    {result.compromise ? (
                      <>
                        <div className="agent-compromise-reasons">
                          <strong>为什么只能折中</strong>
                          <ul>{result.compromise.reasons.map((reason, index) => <li key={`${reason}-${index}`}>{reason}</li>)}</ul>
                        </div>
                        <div className="agent-diff-wrap">
                          <table className="agent-diff-table">
                            <thead><tr><th>原需求</th><th>当前方案</th><th>差别 / 影响</th></tr></thead>
                            <tbody>
                              {result.compromise.differences.map((row, index) => (
                                <tr key={`${row.code}-${index}`}>
                                  <td data-label="原需求">{row.requirement}</td>
                                  <td data-label="当前方案">{row.actual}</td>
                                  <td data-label="差别 / 影响">{row.difference}<code>{row.code}</code></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {result.advisories.length > 0 && (
                          <details className="agent-advisory-raw">
                            <summary>查看程序核验明细（{result.advisories.length} 项）</summary>
                            <ViolationList violations={result.advisories} advisory />
                          </details>
                        )}
                      </>
                    ) : (
                      <ViolationList violations={result.advisories} advisory />
                    )}
                  </div>
                )}
                <div className="agent-result-grid">
                  {result.items.map(({ card, quantity, citedTags }) => (
                    <article key={card.dishId} className="agent-dish">
                      <div className="agent-dish-top">
                        <div><h3><Link onNavigate={rememberResult} href={`/dishes/${encodeURIComponent(card.dishId)}?mode=${result.mode}`}>{card.name}</Link></h3><p>{card.canteen}{card.location ? ` · ${card.location}` : ""}</p></div>
                        <div className="agent-dish-price">{quantity > 1 && <span>×{quantity}</span>}<strong>{card.priceLabel}</strong></div>
                      </div>
                      <div className="agent-dish-facts">
                        <span>{card.categoryLabel}{card.subcategory ? ` / ${card.subcategory}` : ""}</span>
                        <span>{card.spiceLevel ? `辣度：${card.spiceLabel}${card.spiceSource === "name" ? "（菜名初标·待审）" : ""}` : "辣度未标注"}</span>
                        {card.mode === "demo" && <span>历史示例</span>}
                      </div>
                      {citedTags.length > 0 && (
                        <div className="agent-citations">
                          <small>菜品标签</small>
                          <ul>{citedTags.map((tag) => <li key={tag.id} title={tag.evidence} className={[tag.subjective ? "subjective" : "", tag.provisional ? "provisional" : ""].filter(Boolean).join(" ")}><b>{tag.label}</b><code>{tag.id}</code>{tag.subjective && <em>主观口碑</em>}{tag.provisional && <em>菜名初标·待审</em>}</li>)}</ul>
                        </div>
                      )}
                      {card.warnings.length > 0 && <p className="agent-dish-warning">待注意：{card.warnings.join("；")}</p>}
                    </article>
                  ))}
                </div>
                {result.fulfillment === "pickup" ? (
                  <div className="agent-pickup-nav">
                    <div className="agent-pickup-nav-head">
                      <span className="agent-pickup-nav-icon"><MapPin size={17} /></span>
                      <div>
                        <b>自提路线</b>
                        <small>点一个取餐点去校园地图；进入后会先让你选出发点，再按步行最短路线显示距离与时间。</small>
                      </div>
                    </div>
                    {routeTargets.length > 0 ? (
                      <div className="agent-pickup-targets">
                        {routeTargets.map((target) => (
                          <Link key={target.id} className="agent-pickup-link" href={`/map?to=${encodeURIComponent(target.id)}&nav=1`}>
                            <MapPin size={14} /> 导航去{target.label} <span>选择出发点 →</span>
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <p className="agent-hint">这份方案的取餐窗口暂未匹配到校园地图锚点，可到「校园地图」手动选择起点和终点。</p>
                    )}
                  </div>
                ) : (
                  <div className="agent-delivery-note">
                    <ShoppingBag size={15} />
                    <span><b>外卖配送</b>：可选多个窗口搭配；这里合计是商品参考价，不含配送费，实际配送范围、费用与时间以结算页为准。</span>
                  </div>
                )}
                <div className="agent-result-foot">
                  <CheckList checks={result.checks} />
                  <p>本次过程：{result.stats.steps} 步 · 模型调用 {result.stats.modelCalls} 次 · 工具调用 {result.stats.toolCalls} 次 · 条件核验 {result.stats.judgeAttempts} 次 · 修订 {result.stats.repairs} 次。</p>
                </div>
              </section>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
