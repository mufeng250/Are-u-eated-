import { z } from "zod";
import type { Recommendation } from "./types";
export const mealCategories = ["main", "snack", "drink", "soup", "dessert"] as const;
export type MealCategory = typeof mealCategories[number];
export const categoryLabels: Record<MealCategory | "unknown", string> = { main:"主食", snack:"配菜／小吃", drink:"饮品", soup:"汤", dessert:"甜品", unknown:"待分类" };
export const categorySchema = z.enum([...mealCategories,"unknown"]);
const count = z.number().int().min(0).max(6);
export const compositionSchema = z.object({ main:count, snack:count, drink:count, soup:count, dessert:count }).strict().refine(x=>Object.values(x).reduce((a,b)=>a+b,0)>=1&&Object.values(x).reduce((a,b)=>a+b,0)<=6,"套餐总数应为1～6份");
export type Composition = z.infer<typeof compositionSchema>;
export const defaultComposition: Composition = {main:1,snack:0,drink:1,soup:0,dessert:0};
export const presetInputSchema = z.object({name:z.string().trim().min(1).max(20),composition:compositionSchema}).strict();
export type MealPreset = z.infer<typeof presetInputSchema> & {id:string;updatedAt:string};
export type BundleRecommendation = { id:string; items:{dish:Recommendation;quantity:number}[]; totalCents:number; storeCount:number; /** 取餐区域（食堂同一层/同一商圈），跨区会写进 matches */ areas?:string[]; areaCount?:number; reason:string; matches:string[]; kind?:"same-store"|"cross-store" };
/** 三种走法：一家店拿齐 / 分店最省 / 主食不动 */
export type Strategy = {
  kind: "same-store" | "cheapest" | "more-sides";
  label: string;
  note: string;
  bundles: BundleRecommendation[];
};
export const progressStages = ["understanding","filtering","composing","validating","complete"] as const;
export type ProgressStage = typeof progressStages[number];
export type RecommendProgress = {stage:ProgressStage;label:string;engine:"ai"|"rules";completedStages?:ProgressStage[]};
export const compositionLabel = (composition:Composition) => mealCategories.filter(k=>composition[k]>0).map(k=>categoryLabels[k]+"×"+composition[k]).join("＋");

/* ── 餐型：这份 SKU 自己是单品，还是一项自带多格的套餐 ── */
export const mealKinds = ["combo", "single"] as const;
export type MealKind = typeof mealKinds[number];
export const mealKindSchema = z.enum(mealKinds);

/** 一份套餐自带的格数，如 {main:1, snack:1, drink:1} */
export type PartCount = Partial<Record<MealCategory, number>>;
export const partCountSchema = z
  .object({
    main: count.optional(),
    snack: count.optional(),
    drink: count.optional(),
    soup: count.optional(),
    dessert: count.optional(),
  })
  .strict();

const PART_RULES: [RegExp, MealCategory][] = [
  [/可乐|雪碧|芬达|果汁|奶茶|咖啡|豆浆|酸梅汤|柠檬水|矿泉水|汽水|苏打|茶饮|红茶|绿茶|奶昔|酸奶|豆奶/, "drink"],
  [/薯条|鸡块|鸡米花|鸡翅|鸡排|烤肠|热狗|串|小吃|小食|虾饼|洋葱圈/, "snack"],
  [/汤|羹/, "soup"],
  [/蛋糕|甜|布丁|双皮奶|冰淇淋|圣代|芋圆|西米露/, "dessert"],
  [/堡|饭|面|粉|米线|饺|馄饨|粥|年糕|河粉|卷|饼|套餐饭|盖浇|拌饭/, "main"],
];

/**
 * 从套餐名里数出它自带几格。
 * 「套餐5：劲脆鸡腿堡+薯条+可乐」→ {main:1, snack:1, drink:1}
 * 没有加号时退回按关键词猜一次，至少保证 main 有值。
 * 认不出的片段一律不计数——宁可少算格数，也不把「一份菜+米饭」冒充成整餐。
 */
export function inferComboParts(name: string): PartCount {
  const parts: PartCount = {};
  const chunks = name
    .replace(/^[^：:]*[：:]/, "")
    .split(/[+＋、,，/]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const pieces = chunks.length > 1 ? chunks : [name];
  for (const piece of pieces) {
    for (const [re, kind] of PART_RULES) {
      if (re.test(piece)) {
        parts[kind] = (parts[kind] ?? 0) + 1;
        break;
      }
    }
  }
  if (!parts.main && !parts.snack && !parts.drink && !parts.soup && !parts.dessert) parts.main = 1;
  return parts;
}

/** 这份商品自带哪些格；套餐未标注组成时按菜名推 */
export function partsOf(dish: { meal_kind?: MealKind; combo_parts?: PartCount; combo_verified?: boolean; name: string }): PartCount {
  if (dish.combo_verified && dish.combo_parts) return dish.combo_parts;
  return {};
}

/** 自带格数是否已覆盖需求（可超不可缺），返回缺哪几格 */
export function missingParts(parts: PartCount, need: Composition) {
  const missing: MealCategory[] = [];
  for (const k of mealCategories) if ((parts[k] ?? 0) < need[k]) missing.push(k);
  return missing;
}
