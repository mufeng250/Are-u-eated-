import { matchesSpicePolicy,effectiveSpice,isDrinkWithoutSpice,extractScopedSpicePhrases } from "./spice";
import { mealCategories } from "./meal-types";
import type { Constraints, MenuItem, Recommendation } from "./types";

const aliases: Record<string, string[]> = {
  鸡蛋: ["鸡蛋", "蛋炒", "炒蛋", "煎蛋", "卤蛋", "蛋花", "荷包蛋", "蒸蛋", "茶叶蛋", "蛋饼", "蛋液", "蛋黄", "蛋白", "鸭蛋", "鹌鹑蛋"],
  蛋: ["鸡蛋", "鸭蛋", "蛋液", "蛋黄", "蛋白"],
  花生: ["花生", "花生油"],
  牛奶: ["牛奶", "奶酪", "奶油", "乳清", "黄油"],
  乳制品: ["牛奶", "奶酪", "奶油", "乳清", "黄油"],
  大豆: ["大豆", "豆腐", "豆浆", "酱油", "豆皮"],
  海鲜: ["鱼", "虾", "蟹", "贝", "鱿鱼", "蚝"],
  坚果: ["花生", "核桃", "杏仁", "腰果", "榛子"],
  麸质: ["小麦", "面", "馒头", "饺", "包子", "酱油"],
  猪肉: ["猪肉", "排骨", "五花肉", "肉末"],
  香菜: ["香菜", "芫荽"],
};
function contains(text: string, token: string) {
  return text.includes(token) || (Object.hasOwn(aliases, token) && aliases[token].some((word) => text.includes(word)));
}
/** Check visible conflicts independently of whether the ingredient list is complete. */
export function dietaryConflict(item: MenuItem, c: Constraints) {
  const excluded = new Set(c.exclude);
  const names = { main: ["主食"], snack: ["配菜", "小吃"], drink: ["饮料", "饮品"], soup: ["汤"], dessert: ["甜品", "甜点"] };
  for (const category of mealCategories) {
    const covered = item.category === category || (item.meal_kind === "combo" && (item.combo_parts?.[category] ?? 0) > 0);
    if (covered && (excluded.has(category) || names[category].some(name => excluded.has(name)))) return true;
  }
  const text = [item.name, ...item.ingredients].join(" ");
  return [...c.exclude, ...c.avoid, ...c.allergies].some(token => contains(text, token));
}

export function filterMenu(
  menu: MenuItem[],
  c: Constraints,
  seen: string[] = [],
  spiceScope: "single" | "bundle" = "single",
) {
  return menu.filter((item) => {
    if (seen.includes(item.id)) return false;
    if (c.budget !== null && (item.price === null || item.price > c.budget))
      return false;
    if (c.canteen && item.canteen !== c.canteen) return false;
    if(c.store&&(item.location||"").split(/[·｜|]/).at(-1)?.trim()!==c.store)return false;
    if (!matchesSpicePolicy(item,c,spiceScope)) return false;
    if (item.is_option) return false; // 加饭/加粉/加量这类不是菜品
    if (dietaryConflict(item, c)) return false;
    if (
      (c.avoid.length || c.allergies.length) &&
      (!item.ingredients_verified || !item.ingredients.length)
    )
      return false;
    return true;
  });
}
export function parseLocal(
  message: string,
  original: Constraints,
): Constraints {
  const c = structuredClone(original);
  // Clause-local wishes first: "主食要辣的，其他不限" must not become a global hot rule.
  const scoped = extractScopedSpicePhrases(message);
  if (Object.keys(scoped.spiceByCategory).length) {
    c.spiceByCategory = { ...(c.spiceByCategory ?? {}), ...scoped.spiceByCategory };
  }
  const globalText = Object.keys(scoped.spiceByCategory).length ? scoped.remainder : message;
  const upper =
    globalText.match(
      /(?:预算\s*|不超过\s*|最多\s*|不高于\s*)(\d+(?:\.\d+)?)\s*(?:元|块)?/,
    ) || globalText.match(/(\d+(?:\.\d+)?)\s*(?:元|块)(?:以内|以下|左右)?/);
  if (upper) c.budget = Math.max(0.01, Math.min(500, Number(upper[1])));
  else if (/便宜|省一点/.test(globalText) && c.budget !== null)
    c.budget = Math.max(1, Math.floor(c.budget * 0.8));
  if (/不辣|不要辣|不能吃辣|清淡/.test(globalText)) {c.spice = "none";c.allowUnknownSpice=false;}
  else if (/微辣/.test(globalText)) {c.spice = "mild";c.allowUnknownSpice=false;}
  else if (/想吃辣|要辣|重辣|香辣/.test(globalText)) {c.spice = "hot";c.allowUnknownSpice=false;}
  if(globalText.trim()==="包含辣度待确认餐品")c.allowUnknownSpice=true;
  if(globalText.trim()==="口味改为不限"){c.spice="any";c.allowUnknownSpice=false;}
  for (const token of [
    "香菜",
    "花生",
    "鸡蛋",
    "猪肉",
    "牛肉",
    "羊肉",
    "海鲜",
    "牛奶",
    "大豆",
    "坚果",
    "麸质",
  ]) {
    const allergy = new RegExp(
      `${token}(?:严重)?过敏|过敏[^，。；]{0,4}${token}`,
    );
    const avoidance = new RegExp(
      `(?:不要|不吃|不能吃|不想吃|讨厌)[^，。；]{0,3}${token}`,
    );
    if (allergy.test(message) && !c.allergies.includes(token))
      c.allergies.push(token);
    else if (avoidance.test(message) && !c.avoid.includes(token))
      c.avoid.push(token);
  }
  if (/不(?:想吃|要|吃).*面/.test(message) && !c.exclude.includes("面"))
    c.exclude.push("面");
  if (/不(?:想吃|要|吃).*饭/.test(message) && !c.exclude.includes("饭"))
    c.exclude.push("饭");
  return c;
}
export function mergeExtracted(
  base: Constraints,
  extracted: Partial<Constraints>,
): Constraints {
  // Model extraction may add restrictions, but cannot silently relax explicit UI filters.
  const scoped: NonNullable<Constraints["spiceByCategory"]> = {};
  for (const [category, value] of Object.entries(extracted.spiceByCategory ?? {})) {
    if (value && value !== "any") scoped[category as keyof NonNullable<Constraints["spiceByCategory"]>] = value;
  }
  for (const [category, value] of Object.entries(base.spiceByCategory ?? {})) {
    if (value && value !== "any") scoped[category as keyof NonNullable<Constraints["spiceByCategory"]>] = value;
  }
  return {
    budget:
      base.budget === null
        ? (extracted.budget ?? null)
        : Math.min(base.budget, extracted.budget ?? base.budget),
    spice: base.spice === "any" ? (extracted.spice ?? "any") : base.spice,
    ...(Object.keys(scoped).length ? { spiceByCategory: scoped } : {}),
    ...(base.allowUnknownSpice!==undefined?{allowUnknownSpice:base.allowUnknownSpice}:{}),
    canteen: base.canteen || extracted.canteen || null,
    ...(base.store!==undefined?{store:base.store}:{}),
    avoid: [...new Set([...base.avoid, ...(extracted.avoid || [])])].slice(
      0,
      15,
    ),
    allergies: [
      ...new Set([...base.allergies, ...(extracted.allergies || [])]),
    ].slice(0, 15),
    exclude: [
      ...new Set([...base.exclude, ...(extracted.exclude || [])]),
    ].slice(0, 15),
  };
}
/** An explicit filter on the Agent form takes precedence over text/model guesses. */
export function agentConstraints(message: string, form: Constraints, extracted: Partial<Constraints>) {
  const result = mergeExtracted(parseLocal(message, form), extracted);
  if (form.budget !== null) result.budget = Math.min(form.budget, result.budget ?? form.budget);
  if (form.spice !== "any") {
    result.spice = form.spice;
    result.spiceByCategory = form.spiceByCategory;
    result.allowUnknownSpice = form.allowUnknownSpice;
  }
  return result;
}

export function selectRanked(
  candidates: MenuItem[],
  ids: string[],
): MenuItem[] {
  const byId = new Map(candidates.map((x) => [x.id, x]));
  return [...new Set(ids)]
    .flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
    .slice(0, 3);
}
export function evidence(item: MenuItem, c: Constraints): Recommendation {
  const matches: string[] = [];
  if (c.budget !== null && item.price !== null)
    matches.push(`¥${item.price}，在 ¥${c.budget} 预算内`);
  const spice=effectiveSpice(item);
  if (spice)
    matches.push(
      { none: "菜单标注不辣", mild: "菜单标注微辣", hot: "菜单标注辣味" }[
        spice
      ],
    );
  if(c.spice!=="any"&&!spice&&!isDrinkWithoutSpice(item))matches.push("辣度待确认，请向窗口询问，尚不能保证符合所选口味");
  if (c.canteen) matches.push(`来自${c.canteen}`);
  if (c.avoid.length) matches.push("已按已核实食材筛选忌口");
  if (c.allergies.length)
    matches.push("已按菜单标注筛选；交叉接触情况请向窗口确认");
  if (!matches.length) matches.push("来自已确认菜单");
  return { ...item, matches, reason: matches.slice(0, 2).join("；") + "。" };
}
