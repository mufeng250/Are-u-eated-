import { toCents } from "../commerce-types";
import type { FeedbackSummary } from "../feedback-types";
import { categoryLabels, type MealCategory } from "../meal-types";
import { effectiveSpice, spiceLabels } from "../spice";
import type { MenuItem } from "../types";
import {
  buildKnowledgeTags,
  buildWarnings,
  formatYuan,
  spiceSourceOf,
  type DishEvidenceCard,
} from "./tags";

export type CardBuildOptions = {
  mode: "live" | "demo";
  feedbackByDish?: Record<string, FeedbackSummary>;
};

function valueOrNull<T>(value: T | undefined | null): T | null {
  return value === undefined || value === null ? null : value;
}

/**
 * One dish -> one evidence card (one RAG chunk). The text is rendered from
 * existing fields only; there is deliberately no generative copy here.
 */
export function buildDishCard(item: MenuItem, options: CardBuildOptions): DishEvidenceCard {
  const category = item.category && item.category !== "unknown" ? item.category : ("unknown" as const);
  const categoryLabel = categoryLabels[category as MealCategory | "unknown"] ?? "待分类";
  const categoryVerified = category !== "unknown" && item.category_verified === true;
  const cents = toCents(item.price);
  const level = effectiveSpice(item);
  const source = spiceSourceOf(item);
  const feedback = options.feedbackByDish?.[item.id];
  const tags = buildKnowledgeTags(item, feedback);
  const warnings = buildWarnings(item);
  const ingredientsVerified = item.ingredients_verified === true && item.ingredients.length > 0;
  const comboVerified = item.meal_kind === "combo" && item.combo_verified === true && !!item.combo_parts;
  const card: Omit<DishEvidenceCard, "text" | "searchText"> = {
    dishId: item.id,
    mode: item.dataset ?? options.mode,
    name: item.name,
    canteen: item.canteen,
    location: item.location ?? null,
    portion: item.portion ?? null,
    priceCents: cents,
    priceLabel: cents === null ? "价格待核实" : formatYuan(cents),
    category,
    categoryLabel,
    subcategory: item.subcategory ?? null,
    categoryVerified,
    mealKind: item.meal_kind ?? null,
    comboVerified,
    comboParts: comboVerified ? item.combo_parts ?? null : null,
    isOption: item.is_option === true,
    spiceLevel: level,
    spiceLabel: level ? spiceLabels[level] : "辣度未标注",
    spiceSource: source,
    ingredientsVerified,
    ingredients: ingredientsVerified ? [...item.ingredients] : [],
    tags,
    warnings,
    provenance: {
      sourceLabel: valueOrNull(item.source_label),
      sourceUrl: valueOrNull(item.source_url),
      sourceDate: valueOrNull(item.source_date),
      verifiedAt: valueOrNull(item.verified_at),
    },
  };

  const lines = [
    `[菜品 ${card.mode}:${card.dishId}] ${card.name}`,
    `位置：${card.canteen}${card.location ? ` · ${card.location}` : ""}${card.portion ? `｜份量：${card.portion}` : ""}｜${card.priceLabel}`,
    `用途：${card.categoryLabel}${card.subcategory ? ` / ${card.subcategory}` : ""}（${card.categoryVerified ? "已人工核实" : "未核实"}）`,
    card.spiceLevel
      ? `辣度：${card.spiceLabel}（${card.spiceSource === "name" ? "菜名初标，待人工审查；未向窗口另行核实" : "菜单明确标注"}）`
      : "辣度：未标注或无法从文字判断（不是“不辣”）",
    card.mealKind === "combo"
      ? `套餐：${card.comboVerified ? `现成套餐，组成已核实：${JSON.stringify(card.comboParts)}` : "现成套餐，但组成未核实"}`
      : "套餐：非现成套餐，单份售卖",
    card.ingredientsVerified
      ? `配料标注：${card.ingredients.join("、")}（不等同过敏原检测或交叉接触保证）`
      : "配料：未核实（不能保证过敏或忌口安全）",
  ];
  if (feedback?.available && feedback.topTags.length) {
    lines.push(
      `用户口碑（主观，审核通过）：${feedback.topTags.map((t) => `${t.label} ${t.count}人`).join("、")}；赞 ${feedback.likes} / 踩 ${feedback.dislikes}`,
    );
  }
  if (card.tags.length) lines.push(`可引用证据标签：${card.tags.map((t) => `${t.id}（${t.label}）`).join("；")}`);
  if (card.warnings.length) lines.push(`注意：${card.warnings.join("；")}`);
  lines.push(
    `来源：${card.provenance.sourceUrl ?? "未提供链接"}${card.provenance.sourceDate ? `｜资料日期 ${card.provenance.sourceDate}` : ""}${card.provenance.sourceLabel ? `｜${card.provenance.sourceLabel}` : ""}`,
  );
  const text = lines.join("\n");
  const searchText = [
    card.name,
    card.name,
    card.canteen,
    card.location ?? "",
    card.categoryLabel,
    card.subcategory ?? "",
    card.portion ?? "",
    card.spiceLevel ? card.spiceLabel : "",
    ...card.ingredients,
    ...card.tags.filter((t) => t.kind !== "price").map((t) => t.label),
    ...(feedback?.topTags.map((t) => t.label) ?? []),
  ]
    .filter(Boolean)
    .join(" ");

  return { ...card, text, searchText };
}

export function buildEvidenceCards(menu: MenuItem[], options: CardBuildOptions): DishEvidenceCard[] {
  return menu.map((item) => buildDishCard(item, options));
}

/** Compact view handed to a model in search_menu observations. */
export function compactCard(card: DishEvidenceCard) {
  return {
    dishId: card.dishId,
    name: card.name,
    price: card.priceLabel,
    priceCents: card.priceCents,
    canteen: card.canteen,
    location: card.location,
    category: card.categoryLabel,
    subcategory: card.subcategory,
    categoryVerified: card.categoryVerified,
    mealKind: card.mealKind,
    comboVerified: card.comboVerified,
    comboParts: card.comboParts,
    spice: card.spiceLabel,
    spiceLevel: card.spiceLevel,
    spiceSource: card.spiceSource,
    ingredientsVerified: card.ingredientsVerified,
    tags: card.tags.map((tag) => ({ id: tag.id, label: tag.label, ...(tag.subjective ? { subjective: true } : {}), ...(tag.provisional ? { provisional: true } : {}) })),
    warnings: card.warnings,
  };
}
