import { categoryLabels, type MealCategory } from "../meal-types";
import type { MenuItem } from "../types";
import type { VisionObservation } from "./schema";

const INGREDIENT_KEYWORDS: Record<string, string[]> = {
  鸡肉: ["鸡", "鸡排", "鸡腿", "鸡胸", "鸡翅", "鸡米花", "脆皮鸡", "手撕鸡"],
  猪肉: ["猪", "排骨", "五花", "里脊", "火腿", "腊肠", "香肠", "培根", "肉肠", "酥肉"],
  牛肉: ["牛", "肥牛"],
  羊肉: ["羊"],
  鸭肉: ["鸭"],
  鱼: ["鱼"],
  "虾/海鲜": ["虾", "蟹", "鱿鱼", "蚝", "海鲜", "花甲"],
  鸡蛋: ["蛋", "鸡蛋", "荷包蛋", "卤蛋", "茶叶蛋", "咸蛋黄"],
  "豆腐/豆制品": ["豆腐", "豆干", "豆皮", "豆浆", "腐竹", "豆奶"],
  蔬菜: ["菜", "番茄", "西红柿", "土豆", "茄子", "青椒", "尖椒", "西兰花", "木耳", "藕", "笋", "葱", "芹菜", "韭菜", "茴香", "豆角", "黄瓜", "生菜"],
  菌菇: ["菇", "菌", "木耳"],
  薯类: ["土豆", "薯", "红薯", "紫薯"],
  水果: ["葡萄", "橙", "柠檬", "桃", "梨", "莓", "柚", "香蕉", "芒果", "苹果", "橘", "百香果"],
  奶制品: ["奶", "牛奶", "酸奶", "芝士", "奶酪", "奶油", "拿铁", "慕斯"],
  米面主食: ["米饭", "饭", "面", "粉", "米线", "饺", "馄饨", "包", "饼", "汉堡", "烤冷面", "馍", "麦"],
};

const COOKING_KEYWORDS: Record<string, string[]> = {
  炒: ["炒"],
  油炸: ["炸", "酥", "脆皮", "鸡排", "鸡米花", "薯条", "油条", "开花肠"],
  "烤/煎": ["烤", "煎", "铁板", "奥尔良", "手抓饼", "锅贴"],
  "煮/炖/汤": ["汤", "砂锅", "煲", "炖", "煮", "面", "米线", "粉", "馄饨", "饺子", "麻辣烫", "麻辣拌"],
  蒸: ["蒸", "包", "烧麦", "馒头"],
  "拌/凉拌": ["拌", "凉皮", "凉面", "沙拉"],
  "卤/酱": ["卤", "酱", "肘", "鸡腿", "鸭腿"],
  烘焙: ["蛋糕", "慕斯", "布丁", "蛋挞", "面包", "泡芙", "甜品"],
  现制饮品: ["茶", "咖啡", "奶昔", "酸奶", "果汁", "汽水", "可乐", "雪碧"],
};

function includesAny(text: string, words: string[]) { return words.some((word) => text.includes(word)); }
function c01(value: number) { return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0.4)); }

export type VisualCandidate = { dish: MenuItem & { image_url: string }; score: number; matched: string[] };
export type CoarseRecall = { candidates: VisualCandidate[]; topScore: number };

/**
 * Stage-1 deterministic coarse recall. Controlled vision tags are matched against
 * real dish names/subcategories/cooking cues. It deliberately uses additive
 * scoring instead of AND-only filtering so uncertain recognition does not zero out
 * the true dish before the visual reranker sees it.
 */
export function coarseRecall(menu: MenuItem[], observation: VisionObservation, limit = 16): CoarseRecall {
  const c = observation.confidence;
  const subcategories = new Set<string>(observation.subcategories);
  const scored: VisualCandidate[] = [];
  menu.forEach((dish, index) => {
    if (!dish.image_url || dish.is_option) return;
    const text = [dish.name, dish.subcategory ?? "", ...(dish.ingredients ?? [])].join(" ");
    const matched: string[] = [];
    let score = 0;

    if (observation.category !== "unknown") {
      if (dish.category === observation.category) {
        score += 4 * c01(c.overall) + 1.5;
        matched.push(`大类:${categoryLabels[observation.category as MealCategory] ?? observation.category}`);
      } else if (dish.category && dish.category !== "unknown") {
        score -= 3 * c01(c.overall);
      }
    }
    if (dish.subcategory && subcategories.has(dish.subcategory)) {
      score += 9 * Math.max(0.45, c01(c.subcategory));
      matched.push(`细类:${dish.subcategory}`);
    }
    for (const ingredient of observation.ingredients) {
      const words = INGREDIENT_KEYWORDS[ingredient];
      if (words && includesAny(text, words)) {
        score += 2.6 * Math.max(0.35, c01(c.ingredients));
        matched.push(`食材:${ingredient}`);
      }
    }
    for (const method of observation.cooking) {
      const words = COOKING_KEYWORDS[method];
      if (words && includesAny(text, words)) {
        score += 1.5 * Math.max(0.3, c01(c.cooking));
        matched.push(`做法:${method}`);
      }
    }
    // Keep original menu order as deterministic tie-breaker.
    scored.push({ dish: dish as MenuItem & { image_url: string }, score: Math.round(score * 1000) / 1000 + (menu.length - index) * 0.00001, matched });
  });
  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.filter((row) => row.score > 0).slice(0, limit);
  return { candidates, topScore: candidates[0]?.score ?? 0 };
}

export function hitConfidenceThreshold(verdict: string, confidence: number) {
  if (verdict === "same_or_very_close") return confidence >= 0.65;
  if (verdict === "similar") return confidence >= 0.55;
  return false;
}
