import { mealCategories, type Composition, type MealCategory } from "./meal-types";

/**
 * 从一句话里识别"这一餐要几件"。
 *
 * 只有命中下面两种信号才建议走套餐：
 *   ① 像「一份主食一份配菜一份饮料」这样数出 ≥2 个类别
 *   ② 出现「套餐 / 搭配 / 三件套 / 一荤一素」这类词
 * 只是「20 元以内想吃米饭」这种不算——那是挑单品。
 */

const CN_NUM: Record<string, number> = {
  一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6,
};

/** 长词在前，避免「主食」被「面」这类短词抢走 */
const PART_WORDS: [string, MealCategory][] = [
  ["主食", "main"], ["主餐", "main"], ["米饭", "main"], ["盖饭", "main"], ["面食", "main"],
  ["汉堡", "main"], ["饺子", "main"], ["水饺", "main"], ["面包", "main"], ["粥", "main"],
  ["配菜", "snack"], ["小食", "snack"], ["小吃", "snack"], ["副食", "snack"], ["凉菜", "snack"],
  ["饮料", "drink"], ["饮品", "drink"], ["奶茶", "drink"], ["可乐", "drink"], ["咖啡", "drink"],
  ["甜品", "dessert"], ["甜点", "dessert"], ["蛋糕", "dessert"],
  ["汤", "soup"],
];

const PART_RE = new RegExp(
  "([一二两三四五六1-6])\\s*[份杯瓶碗个串]?\\s*(" + PART_WORDS.map(([w]) => w).join("|") + ")",
  "g",
);
const BUNDLE_WORDS = /套餐|搭配|整套|三件套|组合餐|一荤一素|一饭一菜|凑一(份|套)/;

const WORD_TO_PART = new Map(PART_WORDS);

/** 「一份主食一份配菜一份饮料」→ {main:1,snack:1,drink:1}；数不出来返回 null */
export function parseComposition(message: string): Composition | null {
  const text = message.replace(/\s+/g, "");
  const counts: Record<MealCategory, number> = { main: 0, snack: 0, drink: 0, soup: 0, dessert: 0 };
  let hits = 0;
  for (const m of text.matchAll(PART_RE)) {
    const n = CN_NUM[m[1]];
    const part = WORD_TO_PART.get(m[2]);
    if (!n || !part) continue;
    counts[part] += n;
    hits++;
  }
  if (!hits) return null;
  const total = mealCategories.reduce((sum, k) => sum + counts[k], 0);
  if (total < 1 || total > 6) return null; // 超过系统上限就不猜，交给用户自己调
  return counts as Composition;
}

/** 口语词 → 菜单上可能出现的写法（「汉堡」在菜单里常写成「牛堡」「鸡腿堡」） */
export const FOOD_SYNONYMS: Record<string, string[]> = {
  米饭: ["饭"],
  汉堡: ["汉堡", "堡"],
  炸鸡: ["炸鸡", "鸡块", "鸡翅", "鸡排", "鸡米花", "鸡腿"],
  米线: ["米线", "米粉"],
  水饺: ["水饺", "饺子"],
  炒饭: ["炒饭"],
  盖浇饭: ["盖浇饭", "盖饭", "拌饭"],
  面条: ["面", "拉面", "拌面"],
  奶茶: ["奶茶", "奶绿"],
  麻辣烫: ["麻辣烫", "麻辣拌"],
  汤: ["汤", "羹"],
};

/** 菜名是否命中用户点名的品类（含同义写法） */
export function matchesFoodKeyword(name: string, keywords: string[]): boolean {
  return keywords.some((k) => (FOOD_SYNONYMS[k] ?? [k]).some((w) => name.includes(w)));
}

const FOOD_WORDS = ["米饭","汉堡","炸鸡","鸡腿堡","牛肉","猪肉","麻辣烫","麻辣香锅","米线","水饺","馄饨","炒饭","炒面","拌饭","盖浇饭","拉面","面条","年糕","薯条","鸡排","奶茶","咖啡","粥","汤"];

/** 从话里挑出想吃的品类词，用于规则排序时优先命中 */
export function detectFoodKeywords(message: string): string[] {
  return FOOD_WORDS.filter((w) => message.includes(w)&&!new RegExp("(?:不想吃|不想喝|不要喝|不喝|不要|不吃|讨厌|不能吃)[^，。；、]{0,4}"+w).test(message));
}

/**
 * 话里点了某家店的名（如「蜜雪冰城」），返回店名。
 * 店名来自菜单的 location 末段，所以只用真实存在的店去匹配，不会瞎猜。
 */
export function detectStore(message: string, storeNames: string[]): string | null {
  const hits = storeNames.filter((name) => name.length >= 2 && message.includes(name)&&!new RegExp("(?:不要|不吃|不想吃|不去|讨厌)[^，。；、]{0,4}"+name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).test(message));
  if (!hits.length) return null;
  return hits.sort((a, b) => b.length - a.length)[0];
}

/** 这句话是不是在要"一整套"，以及它要的组成是什么 */
export function detectMealIntent(message: string) {
  const composition = parseComposition(message);
  const categories = composition
    ? mealCategories.filter((k) => composition[k] > 0).length
    : 0;
  const bundle = categories >= 2 || BUNDLE_WORDS.test(message);
  return { bundle, composition: bundle ? composition : null };
}

export function detectExcludedFoods(message:string):string[]{
  return FOOD_WORDS.filter(w=>new RegExp("(?:不想吃|不想喝|不要喝|不喝|不要|不吃|不能吃|讨厌)[^，。；、]{0,4}"+w).test(message));
}
