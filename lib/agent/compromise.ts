import { yuan } from "../commerce-types";
import { categoryLabels, compositionLabel, mealCategories, type Composition, type MealCategory } from "../meal-types";
import { effectiveSpice, spiceLabels } from "../spice";
import type { Constraints, MenuItem } from "../types";
import type { AgentProposal, CompromiseDifference, CompromiseDisclosure, JudgeVerdict, JudgeViolation } from "./types";

type DisclosureInput = {
  proposal: AgentProposal;
  constraints: Constraints;
  recommendationType: "single" | "bundle";
  composition: Composition;
  advisories: JudgeViolation[];
  menu: MenuItem[];
  verdict: Pick<JudgeVerdict, "coverage" | "totalCents">;
};

function dishNames(ids: (string | undefined)[], byId: Map<string, MenuItem>) {
  return [...new Set(ids.filter((id): id is string => !!id).map((id) => byId.get(id)?.name ?? id))];
}

function spiceRequirement(c: Constraints) {
  const scoped = (Object.entries(c.spiceByCategory ?? {}) as [MealCategory, Constraints["spice"] | undefined][])
    .filter(([, level]) => level && level !== "any") as [MealCategory, Exclude<Constraints["spice"], "any">][];
  if (scoped.length) {
    return `辣度：${scoped.map(([cat, level]) => `${categoryLabels[cat]}要${spiceLabels[level]}`).join("、")}，其他类别${c.spice === "any" ? "不限" : spiceLabels[c.spice]}`;
  }
  return c.spice === "any" ? "辣度：不限" : `辣度：${c.spice === "none" ? "不辣" : spiceLabels[c.spice]}`;
}

function dietaryRequirement(c: Constraints) {
  const rows: string[] = [];
  if (c.allergies.length) rows.push(`过敏原：${c.allergies.join("、")}`);
  if (c.avoid.length) rows.push(`忌口：不吃${c.avoid.join("、")}`);
  if (c.exclude.length) rows.push(`排除类别：${c.exclude.join("、")}`);
  return rows.length ? rows.join("；") : "用户的忌口/过敏要求";
}

/**
 * Build the mandatory disclosure for a partial (compromise) result.
 *
 * The free-form model summary is useful context, but this function is the
 * deterministic contract: every partial result gets explicit reasons and a
 * requirement-by-requirement difference table derived from strict judge
 * advisories, the user's requested constraints/composition and the real menu.
 */
export function buildCompromiseDisclosure(input: DisclosureInput): CompromiseDisclosure {
  const { proposal, constraints: c, recommendationType, composition, advisories, menu, verdict } = input;
  const reasons: string[] = [];
  const differences: CompromiseDifference[] = [];
  const byId = new Map(menu.map((dish) => [dish.id, dish]));
  const handled = new Set<string>();
  const addReason = (text: string) => { if (!reasons.includes(text)) reasons.push(text); };
  const addDiff = (row: CompromiseDifference) => {
    if (!differences.some((d) => d.code === row.code && d.requirement === row.requirement && d.actual === row.actual)) differences.push(row);
  };
  const has = (code: string) => advisories.some((v) => v.code === code);

  // 1) Composition / missing or extra categories in a bundle.
  const bundleMismatch = advisories.find((v) => v.code === "BUNDLE_MISMATCH");
  if (recommendationType === "bundle" && bundleMismatch) {
    handled.add("BUNDLE_MISMATCH");
    const got = Object.fromEntries(mealCategories.map((cat) => [cat, verdict.coverage?.[cat]?.got ?? 0])) as Record<MealCategory, number>;
    const changed = mealCategories.filter((cat) => composition[cat] !== got[cat]);
    const deltas = changed.map((cat) => composition[cat] > got[cat]
      ? `${categoryLabels[cat]}少 ${composition[cat] - got[cat]} 份`
      : `${categoryLabels[cat]}多 ${got[cat] - composition[cat]} 份`);
    addReason(`按当前预算、证据与可用菜品，无法凑齐原定组成：${deltas.join("、")}`);
    addDiff({
      code: "BUNDLE_MISMATCH",
      requirement: `套餐组成：${compositionLabel(composition)}`,
      actual: `当前方案：${compositionLabel(got as unknown as Composition) || "没有可计入组成的菜品"}`,
      difference: `${deltas.join("；")}；当前不是原定的完整套餐。`,
    });
  }

  // 2) Over budget: show exact totals and how much more budget is needed.
  const overRows = advisories.filter((v) => v.code === "OVER_BUDGET");
  if (overRows.length) {
    handled.add("OVER_BUDGET");
    const row = overRows.find((v) => v.details && typeof v.details.totalCents === "number" && typeof v.details.budgetCents === "number" && typeof v.details.overCents === "number");
    if (row?.details) {
      const total = row.details.totalCents as number;
      const budget = row.details.budgetCents as number;
      const over = row.details.overCents as number;
      addReason(`预算不足：当前方案合计 ¥${yuan(total)}，超过预算 ¥${yuan(budget)}，差 ¥${yuan(over)}`);
      addDiff({
        code: "OVER_BUDGET",
        requirement: `预算：不超过 ¥${yuan(budget)}`,
        actual: `当前合计：¥${yuan(total)}`,
        difference: `超出预算 ¥${yuan(over)}；若保留当前方案，预算需至少增加到约 ¥${yuan(total)}。`,
      });
    } else if (recommendationType === "single" && c.budget !== null) {
      const budget = Math.floor(c.budget * 100 + 0.000001);
      for (const v of overRows) {
        const dish = byId.get(v.dishId ?? "");
        if (!dish || dish.price == null) continue;
        const price = Math.round(dish.price * 100);
        addReason(`「${dish.name}」单价 ¥${yuan(price)}，比预算多 ¥${yuan(price - budget)}`);
        addDiff({
          code: "OVER_BUDGET", requirement: `单品不超过 ¥${yuan(budget)}`,
          actual: `${dish.name} ¥${yuan(price)}`, difference: `这道菜超出预算 ¥${yuan(price - budget)}。`,
        });
      }
    } else {
      const names = dishNames(overRows.map((v) => v.dishId), byId);
      addReason(`预算不足：${names.length ? `「${names.join("、")}」` : "所选菜品"}超出预算`);
      addDiff({
        code: "OVER_BUDGET",
        requirement: c.budget === null ? "预算限制" : `预算：不超过 ¥${yuan(Math.round(c.budget * 100))}`,
        actual: `当前合计约 ¥${yuan(verdict.totalCents)}${names.length ? `（${names.join("、")}）` : ""}`,
        difference: "当前合计超过预算，需要换更便宜的菜或增加预算。",
      });
    }
  }

  // 3) Allergy / dietary restriction cannot be verified from missing ingredient data.
  const unverifiedRows = advisories.filter((v) => v.code === "INGREDIENTS_UNVERIFIED");
  if (unverifiedRows.length) {
    handled.add("INGREDIENTS_UNVERIFIED");
    const names = dishNames(unverifiedRows.map((v) => v.dishId), byId);
    const req = dietaryRequirement(c);
    const guard = [...c.allergies, ...c.avoid].join("、");
    addReason(`配料/过敏原信息未核实，无法证明满足「${req}」的安全要求`);
    addDiff({
      code: "INGREDIENTS_UNVERIFIED",
      requirement: `${req}（需确认不含相关食材并注意交叉接触）`,
      actual: `AI 已按菜名、可见材料保守筛选${names.length ? `（${names.join("、")}）` : ""}，但这些菜品的配料尚未核实`,
      difference: `无法确认完全不含${guard || "相关食材"}及加工交叉接触，只能作为风险提示下的折中参考，不能当作已确认安全；取餐前请向窗口确认。`,
    });
  }

  // 4) Confirmed dietary conflict (verified ingredients / exclude rules).
  const restrictedRows = advisories.filter((v) => v.code === "DIETARY_RESTRICTED");
  if (restrictedRows.length) {
    handled.add("DIETARY_RESTRICTED");
    const names = dishNames(restrictedRows.map((v) => v.dishId), byId);
    addReason(`明确冲突：${names.length ? `「${names.join("、")}」` : "所选菜品"}与用户的忌口/过敏条件不一致`);
    addDiff({
      code: "DIETARY_RESTRICTED",
      requirement: dietaryRequirement(c),
      actual: `当前方案包含「${names.join("、") || "有冲突的菜品"}」`,
      difference: "已核实信息显示存在冲突，此方案不能作为该忌口/过敏要求的合规选择。",
    });
  }

  // 5) Spice policy mismatch.
  const spiceRows = advisories.filter((v) => v.code === "SPICE_MISMATCH");
  if (spiceRows.length) {
    handled.add("SPICE_MISMATCH");
    const names = dishNames(spiceRows.map((v) => v.dishId), byId);
    const actual = names.map((name) => {
      const dish = menu.find((d) => d.name === name);
      const level = dish ? effectiveSpice(dish) : null;
      return `${name}（${level ? spiceLabels[level] : "辣度未知"}）`;
    }).join("、");
    addReason(`辣度证据不满足原要求：${actual}`);
    addDiff({
      code: "SPICE_MISMATCH",
      requirement: spiceRequirement(c),
      actual: `当前菜品：${actual}`,
      difference: "部分或全部菜品的辣度证据与要求不一致；菜名初标/菜单标注不足以确认所需辣度。",
    });
  }

  // 6) Other hard structural constraints that may surface as advisories.
  if (has("CANTEEN_MISMATCH")) {
    handled.add("CANTEEN_MISMATCH");
    const names = dishNames(advisories.filter((v) => v.code === "CANTEEN_MISMATCH").map((v) => v.dishId), byId);
    addReason(`食堂不符：${names.length ? `「${names.join("、")}」` : "部分菜品"}不在指定的「${c.canteen ?? ""}」`);
    addDiff({ code: "CANTEEN_MISMATCH", requirement: `食堂：${c.canteen ?? "指定食堂"}`, actual: `当前包含：${names.join("、") || "其他食堂菜品"}`, difference: "菜品不属于用户指定的食堂，如坚持原食堂请移除这些项。" });
  }
  if (has("STORE_MISMATCH")) {
    handled.add("STORE_MISMATCH");
    addReason(`店家不符：所选菜品不来自指定的「${c.store ?? ""}」`);
    addDiff({ code: "STORE_MISMATCH", requirement: `店家：${c.store ?? "指定店家"}`, actual: "当前方案包含其他店家的菜品", difference: "不满足指定店家要求。" });
  }
  if (has("CATEGORY_UNVERIFIED")) {
    handled.add("CATEGORY_UNVERIFIED");
    const names = dishNames(advisories.filter((v) => v.code === "CATEGORY_UNVERIFIED").map((v) => v.dishId), byId);
    addReason(`用途分类未核实：${names.length ? `「${names.join("、")}」` : "部分菜品"}不能可靠计入套餐组成`);
    addDiff({ code: "CATEGORY_UNVERIFIED", requirement: "套餐每项需有已核实的用途分类或套餐组成", actual: `当前「${names.join("、") || "部分菜品"}」用途待分类/未核实`, difference: "无法确认这些菜品对应原组成中的哪一类，套餐份数可能不准确。" });
  }
  if (has("COMBO_UNVERIFIED")) {
    handled.add("COMBO_UNVERIFIED");
    const names = dishNames(advisories.filter((v) => v.code === "COMBO_UNVERIFIED").map((v) => v.dishId), byId);
    addReason(`现成套餐组成未核实：${names.length ? `「${names.join("、")}」` : "所选套餐"}`);
    addDiff({ code: "COMBO_UNVERIFIED", requirement: "现成套餐需有已核实组成，或改选单品现搭", actual: `当前包含未核实组成的「${names.join("、") || "套餐"}」`, difference: "无法确认其实际包含哪些类别、份数，不能当作已核实套餐。" });
  }
  if (has("ANCHOR_STORE_MISSING")) {
    handled.add("ANCHOR_STORE_MISSING");
    addReason(`指定店约束未满足：方案没有来自「${c.store ?? "指定店"}」的商品`);
    addDiff({ code: "ANCHOR_STORE_MISSING", requirement: `至少一项来自指定店：${c.store ?? "指定店"}`, actual: "当前方案没有指定店商品", difference: "缺少用户点名的店铺商品。" });
  }
  if (has("PRICE_UNKNOWN")) {
    handled.add("PRICE_UNKNOWN");
    const names = dishNames(advisories.filter((v) => v.code === "PRICE_UNKNOWN").map((v) => v.dishId), byId);
    addReason(`价格未知：${names.length ? `「${names.join("、")}」` : "部分菜品"}没有可核实参考价`);
    addDiff({ code: "PRICE_UNKNOWN", requirement: "所有推荐菜品需有已知参考价", actual: `当前「${names.join("、") || "部分菜品"}」价格待核实`, difference: "无法可靠计算合计与是否满足预算。" });
  }

  // 7) Membership-only fallback can be partial for a soft trade-off even with no strict advisory.
  const other = advisories.filter((v) => !handled.has(v.code));
  if (!differences.length) {
    const why = other.length ? other.map((v) => v.message).join("；") : "AI 将此方案作为折中参考提交，未检测到结构化硬约束偏差。";
    addReason(why);
    addDiff({
      code: other[0]?.code ?? "AI_JUDGED_PARTIAL",
      requirement: "用户的完整要求",
      actual: `当前折中方案「${proposal.title}」${proposal.summary ? `：${proposal.summary}` : ""}`,
      difference: "程序未检测到具体硬约束差异；请以方案摘要中说明的未满足项为准。",
    });
  }
  return { reasons, differences };
}
