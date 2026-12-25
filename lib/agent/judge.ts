import { toCents, yuan } from "../commerce-types";
import { filterMenu } from "../engine";
import { categoryLabels, mealCategories, type Composition, type MealCategory } from "../meal-types";
import { matchesSpicePolicy, spiceLabels } from "../spice";
import type { DishEvidenceCard, KnowledgeTag } from "../knowledge/tags";
import type { Constraints, MenuItem } from "../types";
import type { AgentProposal, JudgeCheck, JudgeVerdict, JudgeViolation } from "./types";

/**
 * Deterministic judge. It is not an LLM and owns the final hard verdict:
 * existence, current price, budget, spice/allergen/avoidance, bundle coverage,
 * and whether every citation exists on the dish evidence card.
 */
export type JudgeContext = {
  menu: MenuItem[];
  cards: DishEvidenceCard[];
  mode: "live" | "demo";
  recommendationType: "single" | "bundle";
  constraints: Constraints;
  composition: Composition;
};

function budgetCentsOf(c: Constraints) {
  return c.budget === null ? null : Math.floor(c.budget * 100 + 0.000001);
}

function coverageDiff(expected: Composition, got: Record<MealCategory, number>, allowedComboExtras: Set<MealCategory> = new Set()) {
  return mealCategories
    // A verified ready-made combo may include a bonus course the user did not ask for
    // (e.g. burger set includes fries). Missing categories are still violations, and
    // loose items never get this allowance.
    .filter((k) => expected[k] !== got[k] && !(got[k] > expected[k] && allowedComboExtras.has(k)))
    .map((k) => `${categoryLabels[k]}需要 ${expected[k]} 份、方案给了 ${got[k]} 份`);
}

export function judgeProposal(proposal: AgentProposal, ctx: JudgeContext): JudgeVerdict {
  const violations: JudgeViolation[] = [];
  const byId = new Map(ctx.menu.map((dish) => [dish.id, dish]));
  const cardById = new Map(ctx.cards.map((card) => [card.dishId, card]));
  const c = ctx.constraints;
  const bundle = ctx.recommendationType === "bundle";
  const budgetCents = budgetCentsOf(c);
  const coverage: Record<MealCategory, number> = { main: 0, snack: 0, drink: 0, soup: 0, dessert: 0 };
  const lines: JudgeVerdict["items"] = [];
  const seen = new Set<string>();
  const comboBonusCategories = new Set<MealCategory>();
  let totalCents = 0;

  if (!bundle && proposal.items.length > 3) {
    violations.push({ code: "TOO_MANY_ITEMS", message: `单品推荐最多给 3 道不同候选，你提交了 ${proposal.items.length} 道。` });
  }
  if (bundle && proposal.items.reduce((sum, item) => sum + item.quantity, 0) > 6) {
    violations.push({ code: "TOO_MANY_ITEMS", message: "整餐套餐最多 6 份商品，请减少数量或道数。" });
  }

  for (const [index, item] of proposal.items.entries()) {
    const dish = byId.get(item.dishId);
    const card = cardById.get(item.dishId);
    if (!dish || !card) {
      violations.push({
        code: "UNKNOWN_DISH",
        dishId: item.dishId,
        message: `第 ${index + 1} 项的 dishId「${item.dishId}」不在当前 ${ctx.mode} 菜单中。只能从工具返回的真实 dishId 里选，不能编造或跨模式。`,
      });
      continue;
    }
    if (seen.has(dish.id)) {
      violations.push({ code: "DUPLICATE_DISH", dishId: dish.id, message: `「${dish.name}」重复出现；同一道菜只保留一行并合并数量。` });
      continue;
    }
    seen.add(dish.id);
    if (!bundle && item.quantity !== 1) {
      violations.push({ code: "INVALID_QUANTITY", dishId: dish.id, message: `单品候选「${dish.name}」的 quantity 只能是 1。` });
    }
    if (item.quantity < 1 || item.quantity > 6 || !Number.isInteger(item.quantity)) {
      violations.push({ code: "INVALID_QUANTITY", dishId: dish.id, message: `「${dish.name}」的份量必须是 1–6 的整数。` });
    }

    const unitCents = toCents(dish.price);
    if (unitCents === null) {
      violations.push({ code: "PRICE_UNKNOWN", dishId: dish.id, message: `「${dish.name}」价格待核实，不能纳入任何推荐或预算方案。` });
    }
    if (!bundle && unitCents !== null && budgetCents !== null && unitCents > budgetCents) {
      violations.push({
        code: "OVER_BUDGET",
        dishId: dish.id,
        message: `单品「${dish.name}」参考价 ¥${yuan(unitCents)} 超过预算 ¥${yuan(budgetCents)}。`,
      });
    }
    if (!matchesSpicePolicy(dish, c, bundle ? "bundle" : "single")) {
      const level = card.spiceLevel ? spiceLabels[card.spiceLevel] : "未知/未标注";
      violations.push({
        code: "SPICE_MISMATCH",
        dishId: dish.id,
        message: `「${dish.name}」的辣度证据是「${level}」，不符合所选辣度「${c.spice === "any" ? "不限" : spiceLabels[c.spice]}」。辣度未知不等于不辣。`,
      });
    }
    if (dish.is_option) {
      violations.push({ code: "OPTION_NOT_ALLOWED", dishId: dish.id, message: `「${dish.name}」是加料/附加选项，不是一道独立菜品，不能作为推荐项。` });
    }
    if (c.canteen && dish.canteen !== c.canteen) {
      violations.push({ code: "CANTEEN_MISMATCH", dishId: dish.id, message: `「${dish.name}」不在指定的「${c.canteen}」。` });
    }
    if (!bundle && c.store && (dish.location || "").split(/[·｜|]/).at(-1)?.trim() !== c.store) {
      violations.push({ code: "STORE_MISMATCH", dishId: dish.id, message: `「${dish.name}」不在指定店家。` });
    }

    const scoped: Constraints = { ...c, budget: null, spice: "any", spiceByCategory: undefined, canteen: null, store: null };
    if (!dish.is_option && filterMenu([dish], scoped).length === 0) {
      const needsIngredients = c.avoid.length > 0 || c.allergies.length > 0;
      violations.push({
        code: needsIngredients && !dish.ingredients_verified ? "INGREDIENTS_UNVERIFIED" : "DIETARY_RESTRICTED",
        dishId: dish.id,
        message: needsIngredients && !dish.ingredients_verified
          ? `用户有忌口或过敏约束，但「${dish.name}」的配料未核实/未标注，不能放行；请换一道已核实配料且不冲突的菜。`
          : `「${dish.name}」触犯了忌口、过敏或不想吃的排除条件，请换一道。`,
      });
    }

    if (bundle) {
      if (dish.meal_kind === "combo") {
        if (!(dish.combo_verified === true && dish.combo_parts)) {
          violations.push({ code: "COMBO_UNVERIFIED", dishId: dish.id, message: `「${dish.name}」是现成套餐但组成未核实，不能作为已核实套餐提交；请改选单品现搭。` });
        } else {
          for (const cat of mealCategories) {
            coverage[cat] += (dish.combo_parts[cat] ?? 0) * item.quantity;
            if ((dish.combo_parts[cat] ?? 0) > 0) comboBonusCategories.add(cat);
          }
        }
      } else if (dish.category_verified === true && dish.category && mealCategories.includes(dish.category as MealCategory)) {
        coverage[dish.category as MealCategory] += item.quantity;
      } else {
        violations.push({
          code: "CATEGORY_UNVERIFIED",
          dishId: dish.id,
          message: `「${dish.name}」的用途分类未人工核实（当前：${card.categoryLabel}），不能计入套餐份数；请换一道分类已核实的菜。`,
        });
      }
    }

    const unit = unitCents ?? 0;
    const lineCents = unit * item.quantity;
    totalCents += lineCents;
    lines.push({ dishId: dish.id, name: dish.name, quantity: item.quantity, unitCents: unit, lineCents });
  }

  let coverageReport: JudgeVerdict["coverage"];
  if (bundle) {
    coverageReport = Object.fromEntries(mealCategories.map((k) => [k, { need: ctx.composition[k], got: coverage[k] }])) as NonNullable<JudgeVerdict["coverage"]>;
    const allowedComboExtras = new Set([...comboBonusCategories].filter((cat) => !c.exclude.includes(cat)));
    const diffs = coverageDiff(ctx.composition, coverage, allowedComboExtras);
    if (diffs.length) {
      violations.push({
        code: "BUNDLE_MISMATCH",
        message: `套餐组成不符合用户要求：${diffs.join("；")}。`,
        details: { expected: ctx.composition, got: coverage },
      });
    }
    if (budgetCents !== null && totalCents > budgetCents) {
      violations.push({
        code: "OVER_BUDGET",
        message: `整套方案合计 ¥${yuan(totalCents)} 超过预算 ¥${yuan(budgetCents)}，超了 ¥${yuan(totalCents - budgetCents)}。请换更便宜的合规商品。`,
        details: { totalCents, budgetCents, overCents: totalCents - budgetCents },
      });
    }
    if (c.store) {
      const anchored = proposal.items.some((item) => {
        const dish = byId.get(item.dishId);
        return dish ? (dish.location || "").split(/[·｜|]/).at(-1)?.trim() === c.store : false;
      });
      if (!anchored) {
        violations.push({ code: "ANCHOR_STORE_MISSING", message: "用户指定了店家，但方案里没有任何一项来自指定店。" });
      }
    }
  }

  // Citation grounding: reasons may only cite tag ids that actually exist on
  // that dish's evidence card. Free-text summary is shown as soft AI wording.
  const reasonRows = new Map<string, string[]>();
  for (const reason of proposal.reasons) {
    const current = reasonRows.get(reason.dishId) ?? [];
    current.push(...reason.tagIds);
    reasonRows.set(reason.dishId, current);
  }
  for (const item of proposal.items) {
    const card = cardById.get(item.dishId);
    if (!card) continue;
    const rawTags = reasonRows.get(item.dishId) ?? [];
    if (!rawTags.length) {
      violations.push({
        code: "REASON_MISSING",
        dishId: item.dishId,
        message: `「${card.name}」缺少引用理由；请在 reasons 里为它至少引用一个该菜证据卡上真实存在的 tagId。`,
      });
      continue;
    }
    const allowed = card.tags.map((t) => t.id);
    for (const tagId of [...new Set(rawTags)]) {
      if (!allowed.includes(tagId)) {
        violations.push({
          code: "UNSUPPORTED_CITATION",
          dishId: item.dishId,
          tagId,
          message: `「${card.name}」的理由引用了不存在的标签「${tagId}」。这道菜卡上只能引用：${allowed.join("、") || "（无可引用标签，不能推荐并编造理由）"}。`,
        });
      }
    }
  }

  const codes = new Set(violations.map((v) => v.code));
  const checks: JudgeCheck[] = [
    { id: "menu", label: "菜品 ID 都来自当前菜单", pass: !codes.has("UNKNOWN_DISH") && !codes.has("DUPLICATE_DISH") },
    {
      id: "price",
      label: bundle ? "价格已知且整餐合计不超预算" : "价格已知且每道都在预算内",
      pass: !["PRICE_UNKNOWN", "OVER_BUDGET"].some((code) => codes.has(code)),
    },
    {
      id: "constraints",
      label: "辣度、忌口、过敏、食堂/店家符合硬约束",
      pass: !["SPICE_MISMATCH", "OPTION_NOT_ALLOWED", "CANTEEN_MISMATCH", "STORE_MISMATCH", "INGREDIENTS_UNVERIFIED", "DIETARY_RESTRICTED"].some((code) => codes.has(code)),
    },
    {
      id: "shape",
      label: bundle ? "套餐组成与要求一致、未用未核实分类" : "单品数量符合候选形式",
      pass: !["BUNDLE_MISMATCH", "CATEGORY_UNVERIFIED", "COMBO_UNVERIFIED", "ANCHOR_STORE_MISSING", "TOO_MANY_ITEMS", "INVALID_QUANTITY"].some((code) => codes.has(code)),
    },
    {
      id: "evidence",
      label: "每条理由都有证据卡标签支撑",
      pass: !["REASON_MISSING", "UNSUPPORTED_CITATION"].some((code) => codes.has(code)),
    },
  ];

  return { pass: violations.length === 0, violations, checks, totalCents, items: lines, ...(coverageReport ? { coverage: coverageReport } : {}) };
}

/**
 * Fallback ("compromise") verdict: AI owns soft/hard trade-offs when data is
 * incomplete or the requested bundle is infeasible; the program only verifies
 * that every proposed dish is a real, standalone item in the current menu.
 *
 * It still runs the strict analysis to expose actionable deviations, but those
 * are returned as non-blocking `advisories` for disclosure in the UI.
 */
export function judgeMembershipProposal(proposal: AgentProposal, ctx: JudgeContext): JudgeVerdict {
  const strict = judgeProposal(proposal, ctx);
  const fatalCodes = new Set(["UNKNOWN_DISH", "DUPLICATE_DISH", "OPTION_NOT_ALLOWED"]);
  const disclosureCodes = new Set(["OVER_BUDGET", "BUNDLE_MISMATCH", "SPICE_MISMATCH", "INGREDIENTS_UNVERIFIED", "DIETARY_RESTRICTED", "CANTEEN_MISMATCH", "STORE_MISMATCH", "CATEGORY_UNVERIFIED", "COMBO_UNVERIFIED", "ANCHOR_STORE_MISSING", "PRICE_UNKNOWN"]);
  const violations = strict.violations.filter((v) => fatalCodes.has(v.code));
  // Keep substantive trade-offs for disclosure; citation/format issues are not user-facing compromises.
  const advisories = strict.violations
    .filter((v) => !fatalCodes.has(v.code) && disclosureCodes.has(v.code))
    .map((v) => {
      if (v.code === "INGREDIENTS_UNVERIFIED") {
        const name = v.message.match(/「([^」]+)」/)?.[1] ?? "该菜品";
        return { ...v, message: `「${name}」配料未核实：AI 已按菜名/可见材料保守判断，但无法保证不含过敏原或交叉接触，过敏或严格忌口请向窗口确认。` };
      }
      if (v.code === "DIETARY_RESTRICTED") {
        return { ...v, message: `注意：${v.message.replace(/请换一道。?$/, "")}；如已核实配料确有冲突，应避免选择或向窗口确认。` };
      }
      if (v.code === "OVER_BUDGET" && v.details && typeof v.details.overCents === "number" && typeof v.details.totalCents === "number" && typeof v.details.budgetCents === "number") {
        return { ...v, message: `超出预算：方案合计 ¥${yuan(v.details.totalCents)}，预算 ¥${yuan(v.details.budgetCents)}，需增加约 ¥${yuan(v.details.overCents)}（预算建议至少约 ¥${yuan(v.details.totalCents)}）。` };
      }
      return v;
    });
  return {
    ...strict,
    pass: violations.length === 0,
    violations,
    advisories,
    checks: [{ id: "menu", label: "菜品均来自当前菜单（折中方案只核菜单来源）", pass: violations.length === 0 }],
  };
}

export function citedTagsFor(proposal: AgentProposal, card: DishEvidenceCard): KnowledgeTag[] {
  const ids = new Set(proposal.reasons.filter((r) => r.dishId === card.dishId).flatMap((r) => r.tagIds));
  return card.tags.filter((tag) => ids.has(tag.id));
}
