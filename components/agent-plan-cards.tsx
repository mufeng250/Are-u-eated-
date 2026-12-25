"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ChevronDown, MapPin, Plus, ShoppingBag, Sparkles, Store } from "lucide-react";
import type { AgentPlanResult, AgentResult } from "@/lib/agent/types";
import { navTargetsForItems } from "@/lib/campus-graph";
import { toCents, yuan } from "@/lib/commerce-types";
import { mealCategories } from "@/lib/meal-types";
import type { MenuItem } from "@/lib/types";
import { useCart } from "./cart-provider";
import { userApi } from "./email-login";

function tierInfo(plan: AgentPlanResult) {
  if (plan.tier === "ready_combo") return { label: "现成套餐 · 最省事", className: "tier-ready" };
  if (plan.tier === "same_store") return { label: "同店散件 · 一个窗口", className: "tier-same" };
  if (plan.tier === "cross_store") return { label: `跨店散件 · 需跑 ${plan.storeCount} 个窗口`, className: "tier-cross" };
  return { label: plan.tier === "single" ? "单品候选" : "AI 现搭", className: "tier-custom" };
}

function PlanCompromise({ plan }: { plan: AgentPlanResult }) {
  if (plan.satisfaction !== "partial" || !plan.compromise) return null;
  return (
    <div className="agent-plan-compromise" role="status">
      <div className="agent-plan-compromise-title"><Sparkles size={13} /> 折中参考 · 未完全满足，差别如下</div>
      <div className="agent-compromise-reasons">
        <strong>为什么只能折中</strong>
        <ul>{plan.compromise.reasons.map((reason, index) => <li key={`${reason}-${index}`}>{reason}</li>)}</ul>
      </div>
      <div className="agent-diff-wrap">
        <table className="agent-diff-table">
          <thead><tr><th>原需求</th><th>当前方案</th><th>差别 / 影响</th></tr></thead>
          <tbody>{plan.compromise.differences.map((row, index) => <tr key={`${row.code}-${index}`}><td data-label="原需求">{row.requirement}</td><td data-label="当前方案">{row.actual}</td><td data-label="差别 / 影响">{row.difference}<code>{row.code}</code></td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

export default function AgentPlanCards({ result, onDish }: { result: AgentResult; onDish: () => void }) {
  const cart = useCart();
  const plans = result.plans ?? [];
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState<{ planId: string; ok: boolean; text: string } | null>(null);
  const exactCount = plans.filter((plan) => plan.satisfaction === "exact").length;
  const partialCount = plans.length - exactCount;

  async function addPlan(plan: AgentPlanResult) {
    if (busy) return;
    setBusy(plan.id); setNotice(null);
    try {
      const data = await userApi(`/api/menu?mode=${result.mode}`);
      const latestMenu = (data.items ?? []) as MenuItem[];
      for (const row of plan.items) {
        const latest = latestMenu.find((item) => item.id === row.card.dishId);
        if (!latest || toCents(latest.price) === null || toCents(latest.price) !== row.card.priceCents || (latest.category ?? "unknown") !== row.card.category ||
            latest.name !== row.card.name || latest.canteen !== row.card.canteen || (latest.location ?? null) !== row.card.location ||
            latest.is_option || (latest.dataset && latest.dataset !== result.mode) ||
            (latest.meal_kind ?? null) !== row.card.mealKind ||
            (row.card.categoryVerified && !latest.category_verified) ||
            (row.card.comboVerified && (!latest.combo_verified || !latest.combo_parts ||
              mealCategories.some(key => (latest.combo_parts?.[key] ?? 0) !== (row.card.comboParts?.[key] ?? 0))))) {
          throw new Error(`「${row.card.name}」的菜单或价格有变化，整套未加入，请重新规划。`);
        }
      }
      cart.addBundle(plan.items.map((row) => ({ id: row.card.dishId, mode: result.mode, quantity: row.quantity })));
      cart.setMode(result.mode);
      const count = plan.items.reduce((sum, row) => sum + row.quantity, 0);
      setNotice({ planId: plan.id, ok: true, text: `已整套加入 ${count} 份商品，按 ${plan.storeCount} 个窗口分别结算。` });
    } catch (cause) {
      setNotice({ planId: plan.id, ok: false, text: cause instanceof Error ? cause.message : "整套加入失败，请重试。" });
    } finally { setBusy(""); }
  }

  return (
    <section className="agent-plans" aria-label="AI 推荐方案">
      <div className="agent-plans-head">
        <div>
          <span className="detail-kicker">PLANS · RANKED BY CONVENIENCE</span>
          <h2>AI 为你找到 {plans.length} 个方案</h2>
          <p>按「现成套餐 ＞ 同店散件 ＞ 跨店散件」排序；每套都单独过了法官核验。{exactCount > 0 ? `${exactCount} 套完全满足` : "暂无完全满足方案"}{partialCount > 0 ? ` · ${partialCount} 套折中参考（原因与差别已标在卡内）` : ""}。</p>
        </div>
        <span className="agent-plans-summary"><ShoppingBag size={14} /> 共 {plans.length} 套 <small>各自合计，互不叠加</small></span>
      </div>

      <div className="agent-plan-list">
        {plans.map((plan, index) => {
          const info = tierInfo(plan);
          const targets = plan.fulfillment === "pickup" ? navTargetsForItems(plan.items.map((row) => row.card)) : [];
          const lineTotal = plan.items.reduce((sum, row) => sum + (row.card.priceCents ?? 0) * row.quantity, 0);
          return (
            <article key={plan.id} className={`agent-plan-card ${info.className} ${plan.satisfaction}`}>
              <header className="agent-plan-head">
                <div className="agent-plan-title">
                  <span className="agent-plan-index">方案 {index + 1} · {index === 0 ? "首选" : index === 1 ? "可选" : "备选"}</span>
                  <h3>{plan.title}</h3>
                  <div className="agent-plan-badges">
                    <span className={`agent-tier-badge ${info.className}`}>{info.label}</span>
                    {plan.satisfaction === "exact" ? <span className="agent-status-badge exact"><Check size={12} /> 全部要求已核验</span> : <span className="agent-status-badge partial"><Sparkles size={12} /> 折中参考 · 未完全满足</span>}
                    {plan.fulfillment === "pickup" && plan.areaCount > 1 && <span className="agent-area-warning">自提要跑 {plan.areaCount} 个区域：{plan.areas.map((area) => area.split("|")[1] || area).join("、")}</span>}
                  </div>
                </div>
                <div className="agent-plan-total">
                  <small>{plan.satisfaction === "partial" ? "当前方案商品合计" : "商品合计 · 不含配送费"}</small>
                  <strong>{plan.totalCents === null ? "—" : `¥${yuan(plan.totalCents)}`}</strong>
                  {plan.totalCents !== null && plan.budgetCents !== null && plan.totalCents > plan.budgetCents && <em>比预算高 ¥{yuan(plan.totalCents - plan.budgetCents)}</em>}
                </div>
              </header>

              <p className="agent-plan-summary-text">{plan.summary}</p>
              <PlanCompromise plan={plan} />

              <div className="agent-plan-items">
                {plan.items.map(({ card, quantity, citedTags, imageUrl }) => (
                  <div className="agent-plan-line" key={card.dishId}>
                    <Link onNavigate={onDish} className="agent-plan-thumb" href={`/dishes/${encodeURIComponent(card.dishId)}?mode=${result.mode}`}>
                      {imageUrl ? <img src={imageUrl} alt={`${card.name}参考图`} loading="lazy" /> : <Store size={22} />}
                    </Link>
                    <div className="agent-plan-line-main">
                      <div className="agent-plan-line-title"><Link onNavigate={onDish} href={`/dishes/${encodeURIComponent(card.dishId)}?mode=${result.mode}`}>{card.name}</Link><span>×{quantity}</span></div>
                      <small className="agent-plan-line-meta">{card.categoryLabel}{card.subcategory ? ` / ${card.subcategory}` : ""} · {card.canteen}{card.location ? ` · ${card.location}` : ""}</small>
                      {card.warnings.length > 0 && <small className="agent-plan-line-warn">{card.warnings.join("；")}</small>}
                    </div>
                    <b className="agent-plan-line-price">{card.priceCents === null ? card.priceLabel : `¥${yuan(card.priceCents * quantity)}`}</b>
                  </div>
                ))}
              </div>

              {notice?.planId === plan.id && <p className={`agent-plan-notice ${notice.ok ? "ok" : "error"}`} role="status">{notice.ok ? <Check size={14} /> : null}{notice.text}</p>}

              <footer className="agent-plan-actions">
                <button type="button" className="primary-button agent-plan-add" disabled={!!busy || plan.items.length === 0} onClick={() => void addPlan(plan)}>
                  <Plus size={15} />{busy === plan.id ? "核对菜单…" : "整套加入"}
                </button>
                {plan.fulfillment === "pickup" && (
                  targets.length > 0 ? <div className="agent-plan-nav">{targets.map((target) => <Link key={target.id} className="agent-plan-nav-link" href={`/map?to=${encodeURIComponent(target.id)}&nav=1`}><MapPin size={13} />去{target.label}的路线</Link>)}</div>
                    : <small className="agent-plan-nav-missing"><MapPin size={12} /> 取餐点未匹配地图锚点，可到校园地图手动选点</small>
                )}
                {plan.fulfillment === "delivery" && <small className="agent-plan-delivery"><ShoppingBag size={12} /> 外卖可跨店；合计为商品参考价，不含配送费，以结算页为准</small>}
              </footer>

              <details className="agent-plan-details">
                <summary><ChevronDown size={13} /> 这套的核验结果与证据引用（{plan.items.length} 项 · {plan.checks.length} 项检查）</summary>
                <ul className="agent-plan-checks">{plan.checks.map((check) => <li key={check.id} className={check.pass ? "ok" : "fail"}>{check.pass ? <Check size={12} /> : null}{check.label}</li>)}</ul>
                {plan.items.map(({ card, citedTags }) => <p key={card.dishId}><b>{card.name}</b>：{citedTags.length ? citedTags.map((tag) => `${tag.label}（${tag.id}${tag.provisional ? " · 初标待审" : ""}${tag.subjective ? " · 主观口碑" : ""}）`).join("、") : "仅引用菜品真实卡片属性，无额外证据标签"}</p>)}
                <small>商品行合计 {lineTotal > 0 ? `¥${yuan(lineTotal)}` : cardPricePending(plan)}；AI 说明是软性措辞，硬事实与取舍以核验结果为准。</small>
              </details>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function cardPricePending(plan: AgentPlanResult) {
  return plan.totalCents === null ? "待核实" : `¥${yuan(plan.totalCents)}`;
}
