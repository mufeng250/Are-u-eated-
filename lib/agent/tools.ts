import { ZodError } from "zod";
import { AppError } from "../errors";
import { dietaryConflict, filterMenu } from "../engine";
import { mealCategories } from "../meal-types";
import { compactCard } from "../knowledge/cards";
import { getVocabulary, searchCards } from "../knowledge/retrieval";
import type { DishEvidenceCard } from "../knowledge/tags";
import type { Constraints, MenuItem } from "../types";
import {
  getDishArgsSchema,
  listTagsArgsSchema,
  searchToolArgsSchema,
  toolNameSchema,
  type AgentToolName,
} from "./types";

export type AgentToolContext = {
  /** All dishes in the current mode, for get_dish lookups. */
  cards: DishEvidenceCard[];
  cardById: Map<string, DishEvidenceCard>;
  /**
   * 可规划菜池排除加料选项、未核实套餐、无价格项和已知食材冲突。
   * 缺失配料证据时可以提供标明风险的参考，
   * 确切的 final 仍由严格法官审核；证据不足/凑不齐时可用 compromise 交折中方案。
   */
  eligibleCards: DishEvidenceCard[];
};

export type AgentToolExecution = {
  ok: boolean;
  observation: unknown;
  summary: string;
  arguments: Record<string, unknown>;
};

export function buildAgentToolContext(
  menu: MenuItem[],
  cards: DishEvidenceCard[],
  constraints: Constraints,
  recommendationType: "single" | "bundle",
): AgentToolContext {
  // Keep only reliable structural exclusions here. Semantic/factual judgments
  // (allergy or avoidance when ingredients are unverified, budget trade-offs,
  // mild spice alternatives) belong to the AI planner, not this pre-filter.
  const retrievalConstraints: Constraints = {
    ...constraints,
    store: recommendationType === "bundle" ? null : constraints.store,
    budget: null,
    spice: "any",
    spiceByCategory: undefined,
    allowUnknownSpice: true,
    avoid: [],
    allergies: [],
  };
  const allowedIds = new Set(filterMenu(menu, retrievalConstraints, [], recommendationType).filter(dish => !dietaryConflict(dish, constraints)).map((dish) => dish.id));
  const cardById = new Map(cards.map((card) => [card.dishId, card]));
  let eligibleCards = cards.filter((card) => {
    if (!allowedIds.has(card.dishId)) return false;
    if (card.priceCents === null) return false; // 折中预算也必须有真实参考价
    // An unverified combo must not be presented as a ready meal.
    if (card.mealKind === "combo" && !card.comboVerified) return false;
    if (recommendationType === "bundle") {
      const verifiedSingle = card.mealKind !== "combo" && card.categoryVerified && mealCategories.includes(card.category as (typeof mealCategories)[number]);
      if (!verifiedSingle && !card.comboVerified) return false;
    }
    return true;
  });
  // Keep the original menu order for deterministic tie-breaks.
  eligibleCards = [...eligibleCards].sort((a, b) => menu.findIndex((x) => x.id === a.dishId) - menu.findIndex((x) => x.id === b.dishId));
  return { cards, cardById, eligibleCards };
}

function zodSummary(error: ZodError) {
  return error.issues.slice(0, 4).map((issue) => `${issue.path.join(".") || "arguments"}：${issue.message}`);
}

function describeArgs(tool: AgentToolName, args: Record<string, unknown>) {
  if (tool === "list_tags") return args.kind ? `kind=${String(args.kind)}` : "全部标签";
  if (tool === "get_dish") return `dishId=${String(args.dishId ?? "")}`;
  const keywords = Array.isArray(args.keywords) ? args.keywords.join("、") : "";
  const tags = Array.isArray(args.tags) ? args.tags.join("、") : "";
  return [keywords ? `关键词：${keywords}` : "", tags ? `标签：${tags}` : ""].filter(Boolean).join("；") || "按当前标签浏览";
}

export function runAgentTool(toolName: string, rawArguments: unknown, ctx: AgentToolContext): AgentToolExecution {
  const parsedName = toolNameSchema.safeParse(toolName);
  if (!parsedName.success) {
    return { ok: false, observation: { error: `未知工具 ${toolName}；只能使用 list_tags / search_menu / get_dish，或 action=final。` }, summary: `未知工具 ${toolName}`, arguments: {} };
  }
  const tool = parsedName.data;
  const raw = rawArguments && typeof rawArguments === "object" && !Array.isArray(rawArguments) ? (rawArguments as Record<string, unknown>) : {};
  try {
    if (tool === "list_tags") {
      const args = listTagsArgsSchema.parse(rawArguments ?? {});
      const all = getVocabulary(ctx.eligibleCards);
      const tags = args.kind ? all.filter((tag) => tag.kind === args.kind) : all;
      const observation = {
        totalEligible: ctx.eligibleCards.length,
        kind: args.kind ?? "all",
        total: tags.length,
        tags: tags.slice(0, 120).map((tag) => ({ id: tag.id, kind: tag.kind, label: tag.label, count: tag.count, ...(tag.subjective ? { subjective: true } : {}) })),
        note: "这些是当前可规划菜池的标签 id。预算、辣度、过敏/忌口由你根据用户约束和卡片证据自行判断；引用理由必须原样使用这里的 id 或证据卡 tags 里的 id。",
      };
      return { ok: true, observation, summary: `可用标签 ${tags.length} 个（来自 ${ctx.eligibleCards.length} 道可规划菜）`, arguments: args };
    }
    if (tool === "search_menu") {
      const args = searchToolArgsSchema.parse(rawArguments ?? {});
      const result = searchCards(ctx.eligibleCards, args);
      const observation = {
        totalEligible: result.totalEligible,
        totalMatched: result.totalMatched,
        returned: result.returned,
        usedTags: result.usedTags,
        usedKeywords: result.usedKeywords,
        note: result.note,
        items: result.items.map((row) => ({
          ...compactCard(row.card),
          relevance: row.score,
          matchedTags: row.matchedTags,
          matchedTerms: row.matchedTerms,
        })),
      };
      return {
        ok: true,
        observation,
        summary: `检索 ${describeArgs(tool, args as Record<string, unknown>)}：${result.totalMatched} 条命中，返回 ${result.returned} 张证据卡`,
        arguments: args as Record<string, unknown>,
      };
    }
    const args = getDishArgsSchema.parse(rawArguments ?? {});
    const card = ctx.cardById.get(args.dishId);
    if (!card) {
      return { ok: false, observation: { error: `当前菜单没有 dishId「${args.dishId}」，不能编造 ID。` }, summary: `查看失败：未知 dishId ${args.dishId}`, arguments: args };
    }
    const { searchText: _omit, ...cardView } = card;
    return { ok: true, observation: { card: { ...cardView, text: card.text } }, summary: `查看证据卡「${card.name}」`, arguments: args };
  } catch (error) {
    if (error instanceof ZodError) {
      const details = zodSummary(error);
      return { ok: false, observation: { error: `工具参数格式有误：${details.join("；")}` }, summary: `参数格式有误：${details[0] ?? ""}`, arguments: raw };
    }
    if (error instanceof AppError) return { ok: false, observation: { error: error.message }, summary: error.message, arguments: raw };
    return { ok: false, observation: { error: "工具调用失败，请检查参数后重试。" }, summary: "工具调用失败", arguments: raw };
  }
}
