"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Leaf, MapPin, Minus, Plus, RotateCcw, ShieldCheck, ShoppingBag, Wallet, X } from "lucide-react";
import { categoryLabels, defaultComposition, mealCategories, type Composition } from "@/lib/meal-types";
import { defaultConstraints, type Constraints } from "@/lib/types";
import FilterDropdown from "./filter-dropdown";

export type MealFilters = {
  fulfillment: "pickup" | "delivery";
  composition: Composition;
  constraints: Constraints;
  avoidText: string;
  allergyText: string;
};

export function filterCount({ fulfillment, composition, constraints: c }: MealFilters, bundle: boolean) {
  return [
    fulfillment !== "pickup", c.budget !== null, c.spice !== "any", c.canteen,
    c.avoid.length, c.allergies.length, c.exclude.length,
    bundle && mealCategories.some(key => composition[key] !== defaultComposition[key]),
  ].filter(Boolean).length;
}

const ingredients = (text: string) => text.split(/[、，,\s]+/).filter(Boolean);
const budgets = [10, 15, 20, 25, 30, 40, 50];

export default function MealFilterPanel({ initial, bundle, canteens, trigger, onApply, onClose }: {
  initial: MealFilters;
  bundle: boolean;
  canteens: string[];
  trigger: RefObject<HTMLButtonElement | null>;
  onApply: (value: MealFilters) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(initial);
  const { constraints, composition, fulfillment, avoidText, allergyText } = draft;
  const total = mealCategories.reduce((sum, key) => sum + composition[key], 0);
  const budgetValues = [...new Set([...budgets, ...(constraints.budget ? [constraints.budget] : [])])].sort((a, b) => a - b);
  const invalid = [constraints.avoid, constraints.allergies].some(list => list.length > 15 || list.some(name => name.length > 30));
  function patch(value: Partial<Constraints>) {
    setDraft({ ...draft, constraints: { ...constraints, ...value } });
  }
  function reset() {
    setDraft({ ...initial, constraints: defaultConstraints, fulfillment: "pickup", avoidText: "", allergyText: "",
      composition: bundle ? defaultComposition : initial.composition });
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    const button = trigger.current!;
    const previousY = window.scrollY;
    const position = () => {
      if (window.matchMedia("(max-width: 700px)").matches) return;
      const rect = button.getBoundingClientRect();
      const height = Math.min(bundle ? 540 : 408, window.innerHeight - 96);
      const overflow = rect.bottom + 24 + height - window.innerHeight;
      if (overflow > 0) window.scrollBy({ top: overflow, behavior: "instant" });
      const top = Math.max(12, Math.min(button.getBoundingClientRect().bottom + 10, window.innerHeight - 300));
      const left = Math.max(12, Math.min(rect.left + rect.width / 2 - 296, window.innerWidth - 604));
      el.style.setProperty("--panel-top", top + "px");
      el.style.setProperty("--panel-left", left + "px");
    };
    position();
    el.showModal();
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      el.close();
      if (window.scrollY !== previousY) window.scrollTo({ top: previousY, behavior: "instant" });
      button.focus({ preventScroll: true });
    };
  }, [bundle, trigger]);

  return (
    <dialog className="meal-filters" ref={dialog} aria-labelledby="filters-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="filter-sheet">
        <header>
          <h2 id="filters-title">筛选</h2>
          <button type="button" onClick={onClose} aria-label="关闭筛选"><X size={18} /></button>
        </header>
        <div className="filter-fields">
          <div className="filter-options">
            <div className="fulfillment-toggle" role="group" aria-label="取餐方式">
              {(["pickup", "delivery"] as const).map(value => (
                <button type="button" key={value} aria-pressed={fulfillment === value} className={fulfillment === value ? "on" : ""}
                  onClick={() => setDraft({ ...draft, fulfillment: value })}>
                  {value === "pickup" ? <><MapPin size={14} />自提</> : <><ShoppingBag size={14} />外卖</>}
                </button>
              ))}
            </div>
            <FilterDropdown label="食堂" icon={<MapPin size={15} />} value={constraints.canteen || ""}
              onChange={value => patch({ canteen: value || null })}
              options={[{ value: "", label: "全部食堂" }, ...canteens.map(name => ({ value: name, label: name }))]} />
            <FilterDropdown label="每餐预算" icon={<Wallet size={15} />} value={String(constraints.budget ?? "")}
              onChange={value => patch({ budget: value ? Number(value) : null })}
              options={[{ value: "", label: "预算不限" }, ...budgetValues.map(n => ({ value: String(n), label: n + "元以内" }))]} />
            <FilterDropdown label="口味" icon={<Leaf size={15} />} value={constraints.spice}
              onChange={value => patch({ spice: value as Constraints["spice"], allowUnknownSpice: false })}
              options={[{ value: "any", label: "口味不限" }, { value: "none", label: "不辣" },
                { value: "mild", label: "微辣" }, { value: "hot", label: "辣味" }]} />
          </div>
          {constraints.spice !== "any" && (
            <label className="filter-unknown"><input type="checkbox" checked={!!constraints.allowUnknownSpice}
              onChange={event => patch({ allowUnknownSpice: event.target.checked })} />
              包含辣度待确认的菜品（取餐前请询问窗口）</label>
          )}
          {bundle && (
            <section className="agent-composition">
              <div className="agent-composition-head"><span>套餐组成</span><small aria-live="polite">共 {total} 份（可选 1–6 份）</small></div>
              <div className="agent-composition-grid">
                {mealCategories.map(key => {
                  const adjust = (delta: number) => setDraft({ ...draft, composition: { ...composition, [key]: composition[key] + delta } });
                  return <div key={key} className={"agent-counter" + (composition[key] ? " on" : "")}>
                    <span>{categoryLabels[key]}</span>
                    <div>
                      <button type="button" aria-label={"减少" + categoryLabels[key]} onClick={() => adjust(-1)} disabled={!composition[key] || total <= 1}><Minus size={13} /></button>
                      <b>{composition[key]}</b>
                      <button type="button" aria-label={"增加" + categoryLabels[key]} onClick={() => adjust(1)} disabled={total >= 6}><Plus size={13} /></button>
                    </div>
                  </div>;
                })}
              </div>
            </section>
          )}
          <div className="filter-options filter-diet">
            <label>忌口<input value={avoidText} placeholder="例如香菜、猪肉" onChange={event => {
              const text = event.target.value;
              setDraft({ ...draft, avoidText: text, constraints: { ...constraints, avoid: ingredients(text) } });
            }} /></label>
            <label>过敏食材<input value={allergyText} placeholder="例如花生、鸡蛋" onChange={event => {
              const text = event.target.value;
              setDraft({ ...draft, allergyText: text, constraints: { ...constraints, allergies: ingredients(text) } });
            }} /></label>
          </div>
          {invalid && <p role="alert">每栏最多 15 种食材，每种不超过 30 字。</p>}
          <p className="filter-warning"><ShieldCheck size={14} />部分配料未经核实。如有过敏，请向窗口确认配料和交叉接触风险。</p>
          {!!constraints.exclude.length && <button className="text-button" type="button" onClick={() => patch({ exclude: [] })}>
            清除类别排除：{constraints.exclude.join("、")} <X size={12} /></button>}
        </div>
        <footer>
          <button type="button" onClick={reset}><RotateCcw size={14} />重置</button>
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" disabled={invalid} onClick={() => onApply(draft)}>完成</button>
        </footer>
      </div>
    </dialog>
  );
}
