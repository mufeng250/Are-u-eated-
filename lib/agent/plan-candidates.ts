import { anchoredCandidates, bundleCandidates, sameStoreCandidates } from "../bundle-engine";
import { formatYuan } from "../knowledge/tags";
import type { DishEvidenceCard } from "../knowledge/tags";
import { categoryLabels, compositionLabel, type Composition } from "../meal-types";
import type { Constraints, MenuItem } from "../types";
import type { AgentContext, AgentPlanTier, AgentProposal } from "./types";

export type BundlePlanCandidate = {
  id: string;
  tier: Exclude<AgentPlanTier, "single" | "custom">;
  items: { dishId: string; quantity: number }[];
  totalCents: number;
  title: string;
  summary: string;
  stores: string[];
  storeCount: number;
  areas: string[];
  areaCount: number;
};

type ToolPool = { cards: DishEvidenceCard[]; cardById: Map<string, DishEvidenceCard>; eligibleCards: DishEvidenceCard[] };
type LegacyCandidate = { id: string; items: { dish: MenuItem; quantity: number }[]; totalCents: number };

const storeLabel = (dish: { location?: string | null; canteen: string; name?: string }) => {
  return [dish.canteen, dish.location].filter(Boolean).join(" · ");
};
const areaLabel = (dish: { location?: string | null; canteen: string }) => `${dish.canteen}|${(dish.location || "").split(/[·｜|]/)[0].trim()}`;

function finalize(card: DishEvidenceCard, items: LegacyCandidate["items"], totalCents: number): BundlePlanCandidate | null {
  if (!items.length || items.some((row) => !row.dish.id || row.quantity < 1)) return null;
  const stores = [...new Set(items.map((row) => storeLabel(row.dish)))];
  const areas = [...new Set(items.map((row) => areaLabel(row.dish)))];
  const isSingleLine = items.length === 1 && items[0].quantity === 1 && card.mealKind === "combo" && card.comboVerified;
  const tier: BundlePlanCandidate["tier"] = isSingleLine ? "ready_combo" : stores.length === 1 ? "same_store" : "cross_store";
  const shop = storeLabel({ ...card, name: card.name }).split(/[·｜|]/).at(-1)?.trim() || card.canteen;
  const title = tier === "ready_combo" ? `现成套餐 · ${shop}` : tier === "same_store" ? `同店搭配 · ${shop}` : `跨店搭配 · ${stores.length}个窗口`;
  const summary = tier === "ready_combo"
    ? `一份已核实的现成套餐「${card.name}」直接覆盖所需组成，合计 ¥${formatYuan(totalCents).slice(1)}。`
    : tier === "same_store"
      ? `全部来自「${shop}」同一家窗口，现搭凑齐${compositionLabel(Object.fromEntries(items.reduce((acc: [string, number][], row) => { const cat = cardFor(row.dish, card).category; if (cat && cat !== "unknown") { const hit = acc.find((x) => x[0] === cat); if (hit) hit[1] += row.quantity; else acc.push([cat, row.quantity]); } return acc; }, [])) as unknown as Composition)}，无需换店，合计 ¥${formatYuan(totalCents).slice(1)}。`
      : `需要跑 ${stores.length} 个窗口：${stores.map((s) => s.split(/[·｜|]/).at(-1)?.trim() || s).join("、")}；商品合计 ¥${formatYuan(totalCents).slice(1)}。`;
  return { id: "", tier, items: items.map((row) => ({ dishId: row.dish.id, quantity: row.quantity })), totalCents, title: title.slice(0, 40), summary: summary.slice(0, 300), stores, storeCount: stores.length, areas, areaCount: areas.length };
}

// Items in a combo SKU may have card.category main even though parts include several categories; only use dish category for loose lines.
function cardFor(dish: MenuItem, fallback: DishEvidenceCard) {
  return { category: dish.category ?? fallback.category } as DishEvidenceCard;
}

/**
 * Deterministic multi-plan candidate factory for bundle Agent mode.
 * Uses the proven legacy assembly engine only as a structural candidate generator:
 * - new Agent-eligible menu (verified categories / verified combo SKUs, price known, options excluded);
 * - semantic constraints (allergy/avoid/spice) are NOT hard-filtered here — AI selects and strict judge decides,
 *   so missing ingredient data cannot erase every candidate before the Agent runs.
 * Output order is lexicographic by user-requested quality: ready-made combo > same-store loose > cross-store loose.
 */
export function buildBundlePlanCandidates(input: { ctx: AgentContext; toolCtx: ToolPool; max?: number }): BundlePlanCandidate[] {
  const { ctx, toolCtx } = input;
  const budgetCents = ctx.constraints.budget === null ? null : Math.floor(ctx.constraints.budget * 100 + 0.000001);
  if (budgetCents === null) return [];
  const byId = new Map(toolCtx.eligibleCards.map((card) => [card.dishId, card]));
  const menuById = new Map(ctx.menu.map((dish) => [dish.id, dish]));
  const out: BundlePlanCandidate[] = [];
  const seenIds = new Set<string>();

  const anchor = ctx.constraints.store;
  const atAnchor = (dish: MenuItem) => (dish.location ?? "").split(/[·｜|]/).at(-1)?.trim() === anchor;

  // Tier 0: one verified ready-made combo SKU covers everything requested. A combo may
  // carry a bonus course (e.g. burger set includes fries) when the user did not exclude it;
  // the judge uses the same allowance only for verified combo SKUs, never for loose extras.
  for (const card of toolCtx.eligibleCards) {
    if (card.mealKind !== "combo" || !card.comboVerified || card.priceCents === null || card.priceCents > budgetCents) continue;
    const parts = card.comboParts ?? {};
    const covers = (["main", "snack", "drink", "soup", "dessert"] as const).every((cat) => (parts[cat] ?? 0) >= ctx.composition[cat]);
    const dish = menuById.get(card.dishId);
    if (!covers || !dish || (anchor && !atAnchor(dish))) continue;
    const extras = (["main", "snack", "drink", "soup", "dessert"] as const)
      .filter((cat) => (parts[cat] ?? 0) > ctx.composition[cat] && !ctx.constraints.exclude.includes(cat))
      .map((cat) => `${categoryLabels[cat]}多 ${(parts[cat] ?? 0) - ctx.composition[cat]} 份`);
    const built = finalize(card, [{ dish, quantity: 1 }], card.priceCents);
    if (built) {
      if (extras.length) built.summary = `一份已核实的现成套餐「${card.name}」覆盖全部所需组成，还包含套餐自带的额外份量（${extras.join("、")}）；商品合计 ¥${(card.priceCents / 100).toFixed(2).replace(/\.00$/, "")}，仍在预算内。`.slice(0, 300);
      built.id = `candidate:${dish.id}`; if (!seenIds.has(built.id)) { seenIds.add(built.id); out.push(built); }
    }
  }

  const singles = toolCtx.eligibleCards.filter((c) => c.mealKind !== "combo" && c.categoryVerified).flatMap((c) => {
    const dish = menuById.get(c.dishId);
    return dish ? [dish] : [];
  });
  // Keep the actual budget for sum-pruning, but clear semantic filters that depend on unverified data.
  const structural: Constraints = { ...ctx.constraints, budget: budgetCents / 100, avoid: [], allergies: [], spice: "any", spiceByCategory: undefined, allowUnknownSpice: true, exclude: [] };
  // Explicit exclude was already applied to eligibleCards; keep it cleared here for single items too.
  const add = (candidates: LegacyCandidate[]) => {
    for (const candidate of candidates) {
      if (!candidate.items.length || candidate.totalCents > budgetCents) continue;
      if (anchor && !candidate.items.some(({ dish }) => atAnchor(dish))) continue;
      const firstCard = byId.get(candidate.items[0].dish.id);
      if (!firstCard) continue;
      const primary = candidate.items.find((row) => byId.get(row.dish.id)?.mealKind === "combo") ?? candidate.items[0];
      const card = byId.get(primary.dish.id) ?? firstCard;
      const built = finalize(card, candidate.items, candidate.totalCents);
      if (!built) continue;
      const id = candidate.id;
      if (seenIds.has(id)) continue;
      built.id = `candidate:${id}`;
      seenIds.add(id); out.push(built);
    }
  };

  // Tier 1: every item from the exact same shop/window. Scope is always "store" — never legacy pickup "area".
  add(sameStoreCandidates(anchor ? singles.filter(atAnchor) : singles, structural, ctx.composition, ctx.mode, [], "store").candidates);
  // Tier 2: globally assembled loose items; classify afterwards so same-shop results are not mislabelled cross-store.
  if (anchor) add(anchoredCandidates(singles, structural, ctx.composition, ctx.mode, anchor)?.candidates ?? []);
  add(bundleCandidates(singles, structural, ctx.composition, ctx.mode).candidates);

  const rank: Record<BundlePlanCandidate["tier"], number> = { ready_combo: 0, same_store: 1, cross_store: 2 };
  out.sort((a, b) => rank[a.tier] - rank[b.tier]
    || (a.tier === "cross_store" ? a.storeCount - b.storeCount || (ctx.fulfillment === "pickup" ? a.areaCount - b.areaCount : 0) : 0)
    || a.totalCents - b.totalCents || a.id.localeCompare(b.id));
  return out.slice(0, input.max ?? 32);
}

/** Turn a deterministic candidate into the same proposal shape as AI-authored plans; reasons cite only real tags from the evidence cards. */
export function proposalForCandidate(candidate: BundlePlanCandidate, toolCtx: ToolPool): AgentProposal {
  return {
    title: candidate.title,
    summary: candidate.summary,
    items: candidate.items.map((row) => ({ dishId: row.dishId, quantity: row.quantity })),
    reasons: candidate.items.flatMap((row) => {
      const card = toolCtx.cardById.get(row.dishId);
      if (!card) return [];
      const tagIds = [...card.tags].sort((a, b) => Number(a.subjective) - Number(b.subjective) || Number(a.provisional) - Number(b.provisional)).slice(0, 3).map((tag) => tag.id);
      return tagIds.length ? [{ dishId: row.dishId, tagIds }] : [];
    }),
  };
}

/** Compact view sent to the model: no full evidence cards, just enough to rank/choose candidate IDs. */
export function promptViewForCandidates(candidates: BundlePlanCandidate[], cardById: Map<string, DishEvidenceCard>, limit = 20) {
  return candidates.slice(0, limit).map((c, index) => ({
    id: c.id,
    rank: index + 1,
    tier: c.tier,
    tierLabel: c.tier === "ready_combo" ? "现成套餐（最好）" : c.tier === "same_store" ? "同店散件（可以）" : `跨店散件（最差，${c.storeCount}个窗口）`,
    totalYuan: c.totalCents / 100,
    items: c.items.map((row) => {
      const card = cardById.get(row.dishId);
      return {
        dishId: row.dishId, name: card?.name ?? "未知菜品", quantity: row.quantity,
        category: card?.categoryLabel ?? "分类待核实", priceYuan: card?.priceCents === null || card?.priceCents === undefined ? null : card.priceCents / 100,
        spice: card?.spiceLabel ?? "未知", warnings: card?.warnings ?? [],
      };
    }),
    stores: c.stores.map((s) => s.split(/[·｜|]/).at(-1)?.trim() || s),
  }));
}
