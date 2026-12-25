import { z } from "zod";
import { categorySchema,compositionSchema,defaultComposition,mealKindSchema,partCountSchema,type BundleRecommendation,type Strategy,type Composition } from "./meal-types";
export const constraintsSchema = z.object({
  budget: z.number().positive().max(500).nullable().default(null),
  spice: z.enum(["any", "none", "mild", "hot"]).default("any"),
  /**
   * Optional per-course spice policy, e.g. { main: "hot" } means "the main
   * dish must be spicy; everything else is unrestricted". Listed categories
   * override the global `spice` value for that category only.
   */
  spiceByCategory: z
    .object({
      main: z.enum(["any", "none", "mild", "hot"]).optional(),
      snack: z.enum(["any", "none", "mild", "hot"]).optional(),
      drink: z.enum(["any", "none", "mild", "hot"]).optional(),
      soup: z.enum(["any", "none", "mild", "hot"]).optional(),
      dessert: z.enum(["any", "none", "mild", "hot"]).optional(),
    })
    .strict()
    .optional(),
  allowUnknownSpice: z.boolean().optional(),
  avoid: z.array(z.string().trim().min(1).max(30)).max(15).default([]),
  allergies: z.array(z.string().trim().min(1).max(30)).max(15).default([]),
  exclude: z.array(z.string().trim().min(1).max(30)).max(15).default([]),
  canteen: z.string().max(80).nullable().default(null),
  store: z.string().trim().min(1).max(120).nullable().optional(),
});
export type Constraints = z.infer<typeof constraintsSchema>;
export const defaultConstraints: Constraints = {
  budget: null,
  spice: "any",
  avoid: [],
  allergies: [],
  exclude: [],
  canteen: null,
};
export const menuInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    category: categorySchema.optional(),
    subcategory: z.string().trim().min(1).max(30).optional(),
    category_verified: z.boolean().optional(),
    combo_verified: z.boolean().optional(),
    /** combo = 这一条 SKU 本身就是一份套餐；single = 单品 */
    meal_kind: mealKindSchema.optional(),
    /** 功能性选项（加饭/加粉/加量/加料…）：不是菜品，不参与推荐和拼装 */
    is_option: z.boolean().optional(),
    /** 套餐自带的格数，如 {main:1,snack:1,drink:1}；单品不填 */
    combo_parts: partCountSchema.optional(),
    canteen: z.string().trim().min(1).max(80),
    location: z.string().trim().max(120).nullable().default(null),
    price: z.preprocess(
      (value) =>
        typeof value === "string"
          ? value.trim() === ""
            ? null
            : Number(value)
          : value,
      z.number().positive().max(500).nullable().default(null),
    ),
    spice: z.enum(["none", "mild", "hot"]).nullable().default(null),
    ingredients: z.array(z.string().trim().min(1).max(30)).max(30).default([]),
    ingredients_verified: z.boolean().default(false),
    source_url: z
      .string()
      .url()
      .max(1500)
      .refine((url) => /^https?:\/\//.test(url))
      .nullable()
      .optional(),
    source_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    portion: z.string().max(80).nullable().optional(),
  })
  .refine(row=>!row.category_verified||(!!row.category&&row.category!=="unknown"),{message:"核实分类前请先选择明确用途。",path:["category"]})
  .refine(row=>!row.combo_verified||(row.meal_kind==="combo"&&!!row.combo_parts&&Object.values(row.combo_parts).some(n=>(n||0)>0)),{message:"核实套餐组成时，请选择现成套餐并填写组成。",path:["combo_parts"]})
  .refine((row) => !row.ingredients_verified || row.ingredients.length > 0, {
    message: "食材已核实时必须填写食材标注。",
    path: ["ingredients"],
  });
export type MenuInput = z.infer<typeof menuInputSchema>;
export type MenuItem = MenuInput & {
  id: string;
  source_id: string;
  verified_at: string;
  source_label: string;
  dataset?: "demo" | "live";
  spice_source?: "name";
  image_url?: string;
  image_source?: string;
};
export type Recommendation = MenuItem & {
  reason: string;
  matches: string[];
  personalReason?: string;
  feedbackSummary?: import("./feedback-types").FeedbackSummary;
};
export type RecommendResponse = {
  personalization?: import("./personalization-engine").PersonalStatus;
  recommendationType?: "single" | "bundle";
  composition?: Composition;
  bundles?: BundleRecommendation[];
  /** 三种走法：一家店拿齐 / 分店最省 / 主食不动 */
  strategies?: Strategy[];
  mainOnlyBundles?: BundleRecommendation[];
  seenBundleIds?: string[];
  status: "ok" | "clarify" | "empty";
  mode: "demo" | "live";
  engine: "ai" | "rules";
  fulfillment?: "pickup" | "delivery";
  /** AI 调用失败、本次退回规则排序 */
  aiFallback?: boolean;
  message: string;
  items: Recommendation[];
  constraints: Constraints;
  seenIds: string[];
  suggestions: string[];
};
export const recommendRequestSchema = z.object({
  recommendationType: z.enum(["single","bundle"]).default("single"),
  composition: compositionSchema.default(defaultComposition),
  seenBundleIds: z.array(z.string().max(80)).max(200).default([]),
  mode: z.enum(["demo", "live"]).default("live"),
  message: z.string().trim().max(1000).default(""),
  constraints: constraintsSchema,
  /** 自提：只搭配同一区域；外卖：允许跨区（结算仍按店分开） */
  fulfillment: z.enum(["pickup", "delivery"]).optional(),
  seenIds: z.array(z.string().max(80)).max(300).default([]),
  refresh: z.boolean().default(false),
});
