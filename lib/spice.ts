import { mealCategories, type MealCategory } from "./meal-types";
import type { Constraints, MenuItem } from "./types";

export const spiceLabels = { none: "不辣", mild: "微辣", hot: "辣味" } as const;
export type SpiceLevel = keyof typeof spiceLabels;
export type SpiceChoice = "any" | SpiceLevel;
export type SpiceByCategory = Partial<Record<MealCategory, SpiceChoice>>;

export type NameSpiceConfidence = "explicit" | "strong" | "semantic" | "heuristic" | "uncertain" | "none";
export type NameSpiceJudgement = {
  /** null means: do not add a spice tag (either no clue, or deliberately left for human review). */
  level: SpiceLevel | null;
  reason: string | null;
  confidence: NameSpiceConfidence;
  /** True whenever the value came from interpreting the dish name (never from a verified menu label). */
  provisional: boolean;
  /** Only for confidence === "uncertain": a non-binding hint for the human reviewer. */
  suggested?: SpiceLevel;
};

const NEGATION = /不辣|无辣|免辣|不要辣|不放辣|不加辣|别辣/;
const EXPLICIT_MILD = /微辣/;

function hotCue(text: string): { reason: string; confidence: Exclude<NameSpiceConfidence, "uncertain" | "none"> } | null {
  if (/辣/.test(text)) return { reason: "菜名明确含“辣”字", confidence: "explicit" };
  const strong = text.match(/剁椒|泡椒|麻椒|毛血旺|口水鸡/);
  if (strong) return { reason: `菜名含“${strong[0]}”，属于明确的辛辣菜式字样`, confidence: "strong" };
  const known = text.match(/火鸡面|重庆小面|小炒黄牛肉/);
  if (known) return { reason: `菜名含“${known[0]}”，按常见做法通常带辣，先初标为辣`, confidence: "heuristic" };
  if (/水煮/.test(text) && !/水煮(?:蛋|鸡胸|鸡柳|青菜|时蔬|西兰花|生菜|娃娃菜|肉片?清淡)/.test(text)) {
    return { reason: "菜名含“水煮”，按川式水煮菜名初判为辣（水煮蛋/水煮鸡胸等除外）", confidence: "heuristic" };
  }
  if (/香锅|干锅|冒菜/.test(text)) return { reason: "菜名含香锅/干锅/冒菜，按常见做法通常带辣", confidence: "heuristic" };
  return null;
}

/**
 * Dish-name semantics informed by common culinary usage (and reviewed against
 * public references while building the provisional table). These are
 * deliberately mild, not hard "spicy" claims.
 */
function semanticCue(normalized: string): { level: SpiceLevel; reason: string; confidence: NameSpiceConfidence } | null {
  if (/番茄味/.test(normalized) && /麻辣烫/.test(normalized)) {
    return { level: "none", reason: "番茄味麻辣烫：番茄汤底通常不辣或辣度很低，按不辣初标（个别店家会另加辣，待人工核实）", confidence: "semantic" };
  }
  if (/麻酱味/.test(normalized) && /麻辣拌/.test(normalized)) {
    return { level: "mild", reason: "麻酱味麻辣拌：麻酱口通常不辣或只微微辣，按微辣偏保守初标（因店家而异）", confidence: "semantic" };
  }
  if (/上海辣肉面/.test(normalized)) {
    return { level: "mild", reason: "上海辣肉面：本帮做法以甜咸为主、带微辣，按微辣初标而非重辣", confidence: "semantic" };
  }
  if (/甜辣/.test(normalized)) {
    return { level: "mild", reason: "菜名“甜辣”通常为甜辣酱的微辣档，按微辣初标", confidence: "semantic" };
  }
  if (/椒麻|藤椒/.test(normalized)) {
    return { level: "mild", reason: "椒麻/藤椒风味以花椒麻香为主，通常带轻微辣感（也可能不辣），按微辣初标待审", confidence: "semantic" };
  }
  if (/鱼香|宫保|回锅肉|农家小炒肉|小炒肉|小炒鸡|生炒鸡|农家一碗香/.test(normalized)) {
    return { level: "mild", reason: "常见川湘家常菜名：通常带豆瓣/辣椒的微辣，也可能做成不辣，按微辣初标", confidence: "semantic" };
  }
  if (/青椒|尖椒|线椒|螺丝椒/.test(normalized)) {
    return { level: "mild", reason: "菜名含青椒/尖椒：可能是微辣辣椒，也可能是甜椒；按微辣保守初标待人工核实", confidence: "semantic" };
  }
  if (/酸汤/.test(normalized)) {
    return { level: "mild", reason: "菜名含酸汤：酸汤肥牛/小酥肉等常见做法为酸辣或酸中带微辣（也可能不辣），按微辣初标", confidence: "semantic" };
  }
  if (/油泼|臊子面|拌面皮/.test(normalized)) {
    return { level: "mild", reason: "陕西油泼面/臊子面/拌面皮常配辣椒面或微辣臊子，按微辣初标（店家可能做成不辣）", confidence: "semantic" };
  }
  if (/(?:老坛)?酸菜(?:牛肉|鸡丝)?面/.test(normalized)) {
    return { level: "mild", reason: "酸菜面：老坛酸菜/酸菜牛肉面通常酸香为主、带轻微辣度（也可能不辣），按微辣保守初标", confidence: "semantic" };
  }
  if (/柠檬手撕鸡/.test(normalized)) {
    return { level: "mild", reason: "柠檬手撕鸡常加小米辣但也可做不辣，按微辣保守初标待审", confidence: "semantic" };
  }
  if (/黑臭豆腐/.test(normalized)) {
    return { level: "mild", reason: "黑臭豆腐常配辣椒酱/辣汁，按微辣保守初标（可要求不放辣）", confidence: "semantic" };
  }
  return null;
}

/** Generic self-select combos have no single dish identity: their heat depends on what the customer picks. */
function isVariableCombo(normalized: string) {
  return /超值自选|自选[一二三四]|自选.*件套|^(?:一荤|两荤|两素)|^(?:实惠|轻享|任意)双拼/.test(normalized);
}

/**
 * Name-only, provisional spice judgement.
 *
 * The database has no verified spice fields; this reads ONLY the dish name:
 * - explicit 不辣/免辣 → none (unless another spicy component is also in a mixed SKU)
 * - explicit 微辣 → mild
 * - explicit chili/pepper words → hot (provisional; pending human review)
 * - ambiguous names (青椒/尖椒/酸汤/番茄味麻辣烫/麻酱味麻辣拌/家常小炒…) return null + a review hint
 * - everything else returns null (no evidence, not "not spicy")
 */
export function classifyNameSpice(name: string): NameSpiceJudgement {
  const normalized = String(name ?? "").normalize("NFKC");
  // 麻辣烫/麻辣拌 are neutral base dish names here; their flavor bracket decides.
  // e.g. 麻辣烫（番茄味）is not automatically hot, while 麻辣拌（香辣味）is.
  const withoutBase = normalized.replace(/麻辣烫|麻辣拌/g, "");
  const explicitNone = NEGATION.test(normalized);
  const explicitMild = EXPLICIT_MILD.test(normalized);

  if (explicitNone || explicitMild) {
    const residue = withoutBase.replace(/不辣|无辣|免辣|不要辣|不放辣|不加辣|别辣|微辣/g, "");
    const otherHot = hotCue(residue);
    if (otherHot) {
      return { level: "hot", reason: `菜名同时含明确辛辣成分（${otherHot.reason}）；混合 SKU 按最辣成分计`, confidence: "strong", provisional: true };
    }
    if (explicitMild) return { level: "mild", reason: "菜名明确写“微辣”", confidence: "explicit", provisional: true };
    return { level: "none", reason: "菜名明确写不辣/无辣/免辣", confidence: "explicit", provisional: true };
  }

  const semantic = semanticCue(normalized);
  if (semantic) return { level: semantic.level, reason: semantic.reason, confidence: semantic.confidence, provisional: true };

  const hot = hotCue(withoutBase);
  if (hot) return { level: "hot", reason: hot.reason, confidence: hot.confidence, provisional: true };

  if (/麻辣烫|麻辣拌/.test(normalized)) {
    const flavor = withoutBase.replace(/[（）()\s]/g, "");
    const flavorNote = flavor.match(/番茄味|麻酱味|原味|清汤|骨汤|酸汤/)?.[0];
    if (flavorNote) {
      return {
        level: null,
        reason: `菜名是“${normalized.includes("麻辣烫") ? "麻辣烫" : "麻辣拌"}”但标注了「${flavorNote.replace(/味/g, "")}」口味，可能不辣或微辣，交给人工确认`,
        confidence: "uncertain",
        provisional: true,
        suggested: "none",
      };
    }
    return { level: "hot", reason: "菜名含“麻辣烫/麻辣拌”且未标注清淡口味，按常见麻辣风味初判为辣", confidence: "strong", provisional: true };
  }

  if (isVariableCombo(normalized)) {
    return { level: null, reason: "自选/双拼组合：菜名没有固定菜品与做法，辣度取决于所选菜品，不能按名称定级；留给人工确认或按自选项判断", confidence: "uncertain", provisional: true };
  }

  return { level: "none", reason: "菜名不含辛辣字样或辛辣菜式线索，按名称语义初判为不辣（菜名初标，待人工审查）", confidence: "semantic", provisional: true };
}

export function namedSpice(name: string): MenuItem["spice"] {
  return classifyNameSpice(name).level;
}

export function effectiveSpice(d: Pick<MenuItem, "name" | "spice">): MenuItem["spice"] {
  return d.spice ?? namedSpice(d.name);
}

export function isDrinkWithoutSpice(d: MenuItem) {
  return d.category === "drink" && d.category_verified === true && d.meal_kind !== "combo" && effectiveSpice(d) === null;
}

export function matchesSpiceLevel(d: MenuItem, level: SpiceChoice, allowUnknown = false) {
  if (level === "any") return true;
  const actual = effectiveSpice(d);
  if (actual !== null) return actual === level;
  return isDrinkWithoutSpice(d) || allowUnknown;
}

export function matchesSpice(d: MenuItem, c: Constraints) {
  return matchesSpiceLevel(d, c.spice, c.allowUnknownSpice === true);
}

/** Which meal slots does this SKU fill, using only verified metadata? */
export function verifiedMealCategories(d: Pick<MenuItem, "category" | "category_verified" | "meal_kind" | "combo_verified" | "combo_parts">): MealCategory[] | null {
  if (d.meal_kind === "combo") {
    if (d.combo_verified !== true || !d.combo_parts) return null;
    return mealCategories.filter((cat) => (d.combo_parts?.[cat] ?? 0) > 0);
  }
  if (d.category_verified === true && d.category && mealCategories.includes(d.category as MealCategory)) return [d.category as MealCategory];
  return null;
}

/**
 * Per-category policy:
 *   { spice: "any", spiceByCategory: { main: "hot" } }
 * means only the main slot must be spicy; all other slots stay unrestricted.
 *
 * - In a bundle, a dish covering category K uses spiceByCategory[K] if present,
 *   otherwise the global spice value. (Verified combos cover all their parts.)
 * - In single mode, when any category-specific rule exists, only dishes that
 *   actually belong to one of those targeted categories can be recommended.
 */
export function matchesSpicePolicy(d: MenuItem, c: Constraints, scope: "single" | "bundle"): boolean {
  const map = c.spiceByCategory;
  const targeted = (Object.entries(map ?? {}) as [MealCategory, SpiceChoice | undefined][])
    .filter(([, value]) => value && value !== "any") as [MealCategory, SpiceLevel][];
  if (!targeted.length) return matchesSpice(d, c);
  const covered = verifiedMealCategories(d);
  if (!covered) return scope === "single" ? false : matchesSpice(d, c);
  if (scope === "single") {
    if (!covered.some((cat) => map?.[cat] && map[cat] !== "any")) return false;
  }
  return covered.every((cat) => {
    const required = map?.[cat];
    const level: SpiceChoice = required && required !== "any" ? required : c.spice;
    return matchesSpiceLevel(d, level, c.allowUnknownSpice === true);
  });
}

const SCOPED_NOUNS: Record<MealCategory, string> = {
  main: "主食(?:类)?|米饭|饭类|面食|面类|面条|粉面|饭",
  snack: "配菜(?:小吃)?|小吃|小食|零食",
  drink: "饮品|饮料|喝的|酒水",
  soup: "汤类|汤羹|汤",
  dessert: "甜品|甜点",
};

function choiceFromWord(word: string): SpiceChoice {
  if (/不辣|无辣|免辣|不要辣|别辣/.test(word)) return "none";
  if (/别太辣|不要太辣/.test(word)) return "mild";
  if (/微辣/.test(word)) return "mild";
  if (/重辣|特辣|中辣|辣/.test(word)) return "hot";
  return "any";
}

export type ScopedSpiceExtraction = { spiceByCategory: SpiceByCategory; remainder: string };

/**
 * Extract clause-local spice wishes such as:
 *   "主食要辣的，其他不限" → { main: "hot" }, remainder "，其他不限"
 *   "主食微辣，饮料不要辣" → { main: "mild", drink: "none" }
 * The matched clause is removed from `remainder`, so parseLocal does not then
 * apply the same "辣" as a global rule to every slot.
 */
export function extractScopedSpicePhrases(message: string): ScopedSpiceExtraction {
  let remainder = String(message ?? "").normalize("NFKC");
  const spiceByCategory: SpiceByCategory = {};
  for (const cat of mealCategories) {
    const pattern = new RegExp(
      `(?:${SCOPED_NOUNS[cat]})\\s*(?:都|也|类)?\\s*(?:要|想|吃|喝|来|得|是|选|给我|来个|来点|要个|要份)?\\s*(?:比较|很|稍微有点|稍微|有点|偏|超|特别|特)?\\s*(不辣|无辣|免辣|不要辣|别太辣|不要太辣|别辣|微辣|重辣|特辣|中辣|香辣|辣)`,
      "g",
    );
    remainder = remainder.replace(pattern, (_match, word: string) => {
      spiceByCategory[cat] = choiceFromWord(word);
      return " ";
    });
  }
  return { spiceByCategory, remainder };
}

export function withSpiceEvidence(d: MenuItem): MenuItem {
  if (d.spice !== null && d.spice !== undefined) return d;
  const inferred = namedSpice(d.name);
  return inferred ? { ...d, spice: inferred, spice_source: "name" } : d;
}

export function spiceSourceOf(item: MenuItem): "declared" | "name" | null {
  if (effectiveSpice(item) === null) return null;
  // getMenu() already ran withSpiceEvidence(), so the provenance flag is authoritative.
  if (item.spice_source === "name") return "name";
  return item.spice === null || item.spice === undefined ? "name" : "declared";
}
