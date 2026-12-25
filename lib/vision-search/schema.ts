import { z } from "zod";

/** Controlled vocabulary aligned with the real live menu subcategories. */
export const VISION_SUBCATEGORIES = [
  "米饭餐", "炒饭", "面粉米线", "炒面", "炒粉", "饺子", "馄饨", "包点卷饼", "汉堡", "饼类", "烤冷面",
  "鸡肉小吃", "配菜小吃", "串与肠", "薯条", "面筋", "汤羹", "甜品", "奶茶", "果茶与茶饮", "咖啡", "水与汽水", "乳饮豆饮",
] as const;

export const VISION_INGREDIENTS = [
  "鸡肉", "猪肉", "牛肉", "羊肉", "鸭肉", "鱼", "虾/海鲜", "鸡蛋", "豆腐/豆制品", "蔬菜", "菌菇", "薯类", "水果", "奶制品", "米面主食", "其他肉类",
] as const;

export const VISION_COOKING = [
  "炒", "油炸", "烤/煎", "煮/炖/汤", "蒸", "拌/凉拌", "卤/酱", "烘焙", "现制饮品",
] as const;

export const VISION_COLORS = [
  "红色", "橙色", "金黄色", "棕色", "奶白色", "绿色", "黑色", "透明/无色", "多彩",
] as const;

const confidenceSchema = z.coerce.number().min(0).max(1);

/** Stage 1: image -> controlled visual tags only. No free-form dish identification. */
export const visionObservationSchema = z.object({
  isFood: z.boolean(),
  isSingleDish: z.boolean(),
  reason: z.string().max(240).default(""),
  category: z.enum(["main", "snack", "drink", "soup", "dessert", "unknown"]).default("unknown"),
  subcategories: z.array(z.enum(VISION_SUBCATEGORIES)).max(4).default([]),
  ingredients: z.array(z.enum(VISION_INGREDIENTS)).max(8).default([]),
  cooking: z.array(z.enum(VISION_COOKING)).max(5).default([]),
  colors: z.array(z.enum(VISION_COLORS)).max(4).default([]),
  confidence: z.object({
    overall: confidenceSchema.default(0.5),
    subcategory: confidenceSchema.default(0.5),
    ingredients: confidenceSchema.default(0.4),
    cooking: confidenceSchema.default(0.4),
  }).default({ overall: 0.5, subcategory: 0.5, ingredients: 0.4, cooking: 0.4 }),
  uncertain: z.array(z.string().max(90)).max(5).default([]),
});

export type VisionObservation = z.infer<typeof visionObservationSchema>;

export const RERANK_VERDICTS = ["same_or_very_close", "similar", "loosely_related", "not_similar"] as const;
export type RerankVerdict = (typeof RERANK_VERDICTS)[number];

/** Stage 2: compare Q against candidate photos numbered 1..N; refer to them only by index. */
export const rerankResponseSchema = z.object({
  closeEnough: z.boolean(),
  topPick: z.coerce.number().int().min(1).max(16).nullable().default(null),
  reason: z.string().max(360).default(""),
  matches: z.array(z.object({
    candidate: z.coerce.number().int().min(1).max(16),
    verdict: z.enum(RERANK_VERDICTS),
    confidence: confidenceSchema,
    samePoints: z.array(z.string().max(80)).max(4).default([]),
    differences: z.array(z.string().max(80)).max(4).default([]),
  })).max(8).default([]),
});

export type RerankResponse = z.infer<typeof rerankResponseSchema>;

export type VisionObservedView = {
  isFood: boolean;
  isSingleDish: boolean;
  category: VisionObservation["category"];
  subcategories: string[];
  ingredients: string[];
  cooking: string[];
  colors: string[];
  confidence: VisionObservation["confidence"];
  uncertain: string[];
};

export type VisionDishHit = {
  dishId: string;
  name: string;
  canteen: string;
  location: string | null;
  priceLabel: string;
  imageUrl: string;
  categoryLabel: string;
  subcategory: string | null;
  similarity: "same_or_very_close" | "similar";
  confidence: number;
  samePoints: string[];
  differences: string[];
};

export type VisionSearchResponse = {
  status: "found" | "not_found";
  code?: "not_food" | "multiple_dishes" | "unclear_image" | "no_close_match";
  reason: string;
  observed: VisionObservedView | null;
  candidateCount: number;
  rerankedCount: number;
  matches: VisionDishHit[];
  stats: { stage1Ms: number; recallMs: number; stage2Ms: number; totalMs: number };
};
