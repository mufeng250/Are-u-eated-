import { toCents } from "../commerce-types";
import type { FeedbackSummary } from "../feedback-types";
import { categoryLabels, mealCategories, type MealCategory, type PartCount } from "../meal-types";
import { classifyNameSpice, effectiveSpice, spiceLabels, spiceSourceOf } from "../spice";
import type { MenuItem } from "../types";

/**
 * M1 knowledge layer.
 *
 * Everything in this file is derived deterministically from menu fields that
 * already exist. No model writes a factual tag. Unknown stays unknown.
 */

export type KnowledgeTagKind =
  | "category"
  | "subcategory"
  | "spice"
  | "price"
  | "ingredient"
  | "taste";

export type KnowledgeTagSource = "menu_verified" | "name" | "derived" | "feedback";

export type KnowledgeTag = {
  id: string;
  kind: KnowledgeTagKind;
  label: string;
  /** Short, displayable reason that this tag is allowed to exist. */
  evidence: string;
  source: KnowledgeTagSource;
  /** True only for moderated user taste feedback. Never a factual/safety claim. */
  subjective: boolean;
  /** Name-derived spice tags are provisional until a human reviews the label table. */
  provisional?: boolean;
};

export type DishEvidenceCard = {
  dishId: string;
  mode: "live" | "demo";
  name: string;
  canteen: string;
  location: string | null;
  portion: string | null;
  priceCents: number | null;
  priceLabel: string;
  category: MenuItem["category"] | "unknown";
  categoryLabel: string;
  subcategory: string | null;
  categoryVerified: boolean;
  mealKind: "single" | "combo" | null;
  comboVerified: boolean;
  comboParts: PartCount | null;
  isOption: boolean;
  spiceLevel: "none" | "mild" | "hot" | null;
  spiceLabel: string;
  spiceSource: "declared" | "name" | null;
  ingredientsVerified: boolean;
  ingredients: string[];
  tags: KnowledgeTag[];
  warnings: string[];
  provenance: {
    sourceLabel: string | null;
    sourceUrl: string | null;
    sourceDate: string | null;
    verifiedAt: string | null;
  };
  /** Plain-text version of the card, used by BM25 and by get_dish. */
  text: string;
  /** Weighted search text; the dish name appears twice to give it a small boost. */
  searchText: string;
};

export const PRICE_BANDS = [
  { id: "price:le10", label: "¥10 以内", maxCents: 1000 },
  { id: "price:10_15", label: "¥10–15", maxCents: 1500 },
  { id: "price:15_20", label: "¥15–20", maxCents: 2000 },
  { id: "price:20_30", label: "¥20–30", maxCents: 3000 },
  { id: "price:gt30", label: "¥30 以上", maxCents: Number.POSITIVE_INFINITY },
] as const;

export function priceBandFor(cents: number) {
  return PRICE_BANDS.find((band) => cents <= band.maxCents) ?? PRICE_BANDS[PRICE_BANDS.length - 1];
}

export function formatYuan(cents: number) {
  const value = cents / 100;
  return `¥${Number.isInteger(value) ? value : value.toFixed(2).replace(/0$/, "")}`;
}

function slug(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function buildKnowledgeTags(item: MenuItem, feedback?: FeedbackSummary): KnowledgeTag[] {
  const tags: KnowledgeTag[] = [];
  const push = (tag: KnowledgeTag) => {
    if (!tags.some((existing) => existing.id === tag.id)) tags.push(tag);
  };

  const category = item.category && item.category !== "unknown" ? item.category : null;
  const categoryVerified = category !== null && item.category_verified === true;
  if (categoryVerified && category) {
    push({
      id: `category:${category}`,
      kind: "category",
      label: categoryLabels[category as MealCategory] ?? category,
      evidence: `已人工核实用途分类：${categoryLabels[category as MealCategory] ?? category}`,
      source: "menu_verified",
      subjective: false,
    });
    if (item.subcategory) {
      push({
        id: `subcategory:${item.subcategory}`,
        kind: "subcategory",
        label: item.subcategory,
        evidence: `已人工核实细分类：${item.subcategory}`,
        source: "menu_verified",
        subjective: false,
      });
    }
  }

  const cents = toCents(item.price);
  if (cents !== null) {
    const band = priceBandFor(cents);
    push({
      id: band.id,
      kind: "price",
      label: band.label,
      evidence: `菜单参考价 ${formatYuan(cents)}，落在「${band.label}」档（按价格计算）`,
      source: "derived",
      subjective: false,
    });
  }

  const level = effectiveSpice(item);
  const spiceSource = spiceSourceOf(item);
  if (level && spiceSource) {
    const judged = spiceSource === "name" ? classifyNameSpice(item.name) : null;
    push({
      id: `spice:${level}`,
      kind: "spice",
      label: spiceLabels[level],
      evidence:
        spiceSource === "name"
          ? `菜名初标（待人工审查）：${judged?.reason ?? "依据菜名文字判断"} → ${spiceLabels[level]}；未向窗口另行核实`
          : `菜单字段明确标注辣度：${spiceLabels[level]}`,
      source: spiceSource === "name" ? "name" : "menu_verified",
      subjective: false,
      ...(spiceSource === "name" ? { provisional: true } : {}),
    });
  }

  if (item.ingredients_verified === true && item.ingredients.length > 0) {
    for (const ingredient of item.ingredients) {
      const clean = ingredient.trim();
      if (!clean) continue;
      push({
        id: `ingredient:${slug(clean)}`,
        kind: "ingredient",
        label: clean,
        evidence: `菜单配料栏标注含「${clean}」（仅为标注信息，不等同过敏原检测或交叉接触保证）`,
        source: "menu_verified",
        subjective: false,
      });
    }
  }

  if (feedback?.available) {
    for (const taste of feedback.topTags) {
      push({
        id: `taste:${slug(taste.label)}`,
        kind: "taste",
        label: taste.label,
        evidence: `用户口味评价（主观，审核通过）：${taste.label} · ${taste.count} 人`,
        source: "feedback",
        subjective: true,
      });
    }
  }

  return tags;
}

export function buildWarnings(item: MenuItem): string[] {
  const warnings: string[] = [];
  if (item.is_option) warnings.push("加料或附加选项，不是一道独立菜品，不参与推荐");
  const category = item.category && item.category !== "unknown" ? item.category : null;
  if (item.category_verified !== true || category === null) {
    warnings.push("用途分类尚未人工核实，不能作为套餐硬搭配的组成依据");
  }
  if (toCents(item.price) === null) warnings.push("价格待核实，不能纳入预算方案或结算");
  if (item.meal_kind === "combo" && !(item.combo_verified === true && item.combo_parts)) {
    warnings.push("现成套餐的组成未核实，不能当作已核实套餐提交");
  }
  if (effectiveSpice(item) === null) warnings.push("辣度未标注或无法从文字判断；不等于不辣");
  if (!(item.ingredients_verified === true && item.ingredients.length > 0)) {
    warnings.push("配料未核实，不能作为过敏或忌口的安全依据");
  }
  return warnings;
}

export { spiceSourceOf };
