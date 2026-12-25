import { z } from "zod";
import { compositionSchema, defaultComposition, type Composition, type MealCategory } from "../meal-types";
import type { DishEvidenceCard, KnowledgeTag } from "../knowledge/tags";
import { constraintsSchema, defaultConstraints, type Constraints } from "../types";

export const AGENT_MAX_STEPS = 8;
export const AGENT_MAX_REPAIRS = 2;

export const agentRequestSchema = z
  .object({
    mode: z.enum(["demo", "live"]).default("live"),
    message: z.string().trim().min(1, "请先说说这一餐想怎么吃。").max(1000),
    recommendationType: z.enum(["single", "bundle"]).default("single"),
    fulfillment: z.enum(["pickup", "delivery"]).default("pickup"),
    composition: compositionSchema.default(defaultComposition),
    constraints: constraintsSchema.optional(),
    /** User-authored soft dining rules. Treated as untrusted preference data, never as system instructions. */
    rules: z.string().trim().max(2000, "饭规最多 2000 字。").default(""),
  })
  .strict();

export type AgentRequest = z.infer<typeof agentRequestSchema>;

export const agentProposalSchema = z
  .object({
    title: z.string().trim().min(1).max(40).default("AI 点餐方案"),
    summary: z.string().trim().max(300).default(""),
    items: z
      .array(
        z
          .object({
            dishId: z.string().trim().min(1).max(120),
            quantity: z.number().int().min(1).max(6),
          })
          .strict(),
      )
      .min(1)
      .max(12),
    reasons: z
      .array(
        z
          .object({
            dishId: z.string().trim().min(1).max(120),
            tagIds: z.array(z.string().trim().min(1).max(120)).min(1).max(8),
          })
          .strict(),
      )
      .max(24)
      .default([]),
  })
  .strict();

export type AgentProposal = z.infer<typeof agentProposalSchema>;

export const toolNameSchema = z.enum(["list_tags", "search_menu", "get_dish"]);
export type AgentToolName = z.infer<typeof toolNameSchema>;

export const listTagsArgsSchema = z
  .object({ kind: z.enum(["category", "subcategory", "spice", "price", "ingredient", "taste"]).optional() })
  .strict();
export const searchToolArgsSchema = z
  .object({
    keywords: z.array(z.string().trim().min(1).max(30)).max(8).optional(),
    tags: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    excludeTags: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    limit: z.number().int().min(1).max(12).optional(),
  })
  .strict();
export const getDishArgsSchema = z.object({ dishId: z.string().trim().min(1).max(120) }).strict();

/** The raw action object is parsed loosely first, then each tool validates its own arguments. */
export const rawAgentActionSchema = z
  .object({
    action: z.enum(["list_tags", "search_menu", "get_dish", "final", "final_plans", "compromise", "cannot_satisfy"]),
    note: z.string().max(240).optional(),
    arguments: z.unknown().optional(),
    proposal: z.unknown().optional(),
    planIds: z.array(z.string().trim().min(1).max(180)).max(3).optional(),
  })
  .passthrough();

export type RawAgentAction = z.infer<typeof rawAgentActionSchema>;

export type JudgeViolation = {
  code: string;
  message: string;
  dishId?: string;
  tagId?: string;
  details?: Record<string, unknown>;
};

export type JudgeCheck = { id: string; label: string; pass: boolean };

export type JudgeVerdict = {
  pass: boolean;
  violations: JudgeViolation[];
  /** In membership-only mode these are recorded but do NOT reject the fallback plan. */
  advisories?: JudgeViolation[];
  checks: JudgeCheck[];
  totalCents: number;
  items: { dishId: string; name: string; quantity: number; unitCents: number; lineCents: number }[];
  coverage?: Partial<Record<MealCategory, { need: number; got: number }>>;
};

export type AgentTraceEvent =
  | { seq: number; type: "status"; stage: "thinking" | "tool" | "judging" | "repair" | "done"; message: string }
  | { seq: number; type: "model"; step: number; action: "list_tags" | "search_menu" | "get_dish" | "final" | "final_plans" | "compromise" | "cannot_satisfy" | "invalid"; note: string }
  | {
      seq: number;
      type: "tool";
      step: number;
      tool: AgentToolName;
      arguments: Record<string, unknown>;
      ok: boolean;
      summary: string;
      data?: unknown;
    }
  | { seq: number; type: "proposal"; step: number; attempt: number; proposal: AgentProposal }
  | { seq: number; type: "judge"; step: number; attempt: number; pass: boolean; checks: JudgeCheck[]; violations: JudgeViolation[]; membershipOnly?: boolean; advisories?: JudgeViolation[] };

export type AgentFinalItem = {
  card: DishEvidenceCard;
  /** Reference photo from the current menu (display only; evidence/card still owns facts). */
  imageUrl?: string | null;
  quantity: number;
  citedTags: KnowledgeTag[];
};

export type CompromiseDifference = {
  code: string;
  /** 用户原本提出的要求 */
  requirement: string;
  /** 当前折中方案实际做到的 */
  actual: string;
  /** 二者具体差在哪里、影响是什么 */
  difference: string;
};

export type CompromiseDisclosure = {
  /** 为什么不能给出完全满足的方案（确定性归纳，不依赖模型自由措辞） */
  reasons: string[];
  /** 逐项对比：原需求 vs 当前方案 vs 差别 */
  differences: CompromiseDifference[];
};

export type AgentPlanTier = "ready_combo" | "same_store" | "cross_store" | "single" | "custom";

/** One independently verified recommendation card. Bundle plans contain multiple items; single plans contain one dish. */
export type AgentPlanResult = {
  id: string;
  rank: number;
  tier: AgentPlanTier;
  title: string;
  summary: string;
  items: AgentFinalItem[];
  totalCents: number | null;
  budgetCents: number | null;
  fulfillment: "pickup" | "delivery";
  storeCount: number;
  stores: string[];
  areaCount: number;
  areas: string[];
  satisfaction: "exact" | "partial";
  advisories: JudgeViolation[];
  compromise: CompromiseDisclosure | null;
  checks: JudgeCheck[];
};

export type AgentResult = {
  status: "ok";
  mode: "live" | "demo";
  recommendationType: "single" | "bundle";
  title: string;
  summary: string;
  items: AgentFinalItem[];
  /** Only meaningful for a bundle (a single recommendation returns several alternatives). */
  totalCents: number | null;
  budgetCents: number | null;
  fulfillment: "pickup" | "delivery";
  /** exact = 全部要求均已核验；partial = 有取舍/信息待确认的折中参考方案。 */
  satisfaction: "exact" | "partial";
  /** Strict-check deviations recorded for a partial fallback (never used to reject membership-valid fallback). */
  advisories: JudgeViolation[];
  /** Non-null for partial results: mandatory reason + requirement-by-requirement differences. */
  compromise: CompromiseDisclosure | null;
  /** Up to 3 independently judged recommendation cards, sorted best-first. Legacy top-level fields mirror plans[0]. */
  plans: AgentPlanResult[];
  checks: JudgeCheck[];
  trace: AgentTraceEvent[];
  stats: { modelCalls: number; toolCalls: number; steps: number; judgeAttempts: number; repairs: number };
};

export type AgentStats = AgentResult["stats"];

export type AgentLoopResult =
  | { ok: true; result: AgentResult }
  | { ok: false; error: string; reason: "exhausted" | "invalid" | "clarify" | "cannot_satisfy"; trace: AgentTraceEvent[]; stats: AgentStats };

export type ModelCall = (system: string, user: string, signal?: AbortSignal) => Promise<unknown>;

export type AgentContext = {
  menu: import("../types").MenuItem[];
  cards: DishEvidenceCard[];
  mode: "live" | "demo";
  message: string;
  recommendationType: "single" | "bundle";
  fulfillment?: "pickup" | "delivery";
  composition: Composition;
  constraints: Constraints;
  userRules?: string;
  personalHints?: { dishId: string; name: string; reason: string }[];
  model: ModelCall;
  signal?: AbortSignal;
  onTrace?: (event: AgentTraceEvent) => void;
  maxSteps?: number;
  maxRepairs?: number;
};

export function agentDefaultConstraints(): Constraints {
  return structuredClone(defaultConstraints);
}
