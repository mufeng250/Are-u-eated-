import { sampleMenu } from "../sample-menu";
import { dbConfigured, getMenu } from "../db";
import { withSpiceEvidence } from "../spice";
import { buildEvidenceCards, compactCard } from "../knowledge/cards";
import { getVocabulary, searchCards, type VocabularyEntry } from "../knowledge/retrieval";
import type { DishEvidenceCard, KnowledgeTagKind } from "../knowledge/tags";
import type { MenuItem } from "../types";
import {
  MCP_OUTPUT_NOTICE,
  type GetDishOutput,
  type ListCanteensOutput,
  type ListTagsOutput,
  type McpCanteen,
  type McpCompactDish,
  type McpMode,
  type SearchDishesOutput,
} from "./contract";

export type McpCatalog = { mode: McpMode; menu: MenuItem[]; cards: DishEvidenceCard[] };
export class McpToolError extends Error {
  constructor(message: string) { super(message); this.name = "McpToolError"; }
}

/** Read-only menu snapshot for one tool call; never writes to the database. */
export async function loadMcpCatalog(mode: McpMode): Promise<McpCatalog> {
  let menu: MenuItem[];
  if (mode === "demo") menu = dbConfigured() ? await getMenu("demo") : sampleMenu;
  else menu = dbConfigured() ? await getMenu("live") : [];
  const withEvidence = menu.map(withSpiceEvidence);
  if (!withEvidence.length) throw new McpToolError(mode === "live" ? "真实校园菜单尚未就绪或当前数据源不可用。" : "网络历史示例菜单尚未就绪。");
  return { mode, menu: withEvidence, cards: buildEvidenceCards(withEvidence, { mode }) };
}

export function listCanteensFromCatalog(catalog: McpCatalog): ListCanteensOutput {
  const counts = new Map<string, number>();
  for (const dish of catalog.menu) counts.set(dish.canteen, (counts.get(dish.canteen) ?? 0) + 1);
  const canteens: McpCanteen[] = [...counts].map(([name, dishCount]) => ({ name, dishCount })).sort((a, b) => b.dishCount - a.dishCount || a.name.localeCompare(b.name, "zh-CN"));
  return { mode: catalog.mode, totalDishes: catalog.menu.length, canteens, notice: MCP_OUTPUT_NOTICE };
}

export function listTagsFromCatalog(catalog: McpCatalog, kind?: KnowledgeTagKind): ListTagsOutput {
  const all = getVocabulary(catalog.cards);
  const tags: VocabularyEntry[] = kind ? all.filter((tag) => tag.kind === kind) : all;
  return { mode: catalog.mode, totalEligible: catalog.cards.length, totalTags: tags.length, tags, notice: MCP_OUTPUT_NOTICE };
}

function queryTokens(query?: string) {
  if (!query?.trim()) return [];
  return [...new Set(query.trim().split(/[\s,，、;；/]+/).map((token) => token.trim()).filter(Boolean))].slice(0, 8);
}

export function searchDishesFromCatalog(catalog: McpCatalog, args: { query?: string; tags?: string[]; excludeTags?: string[]; limit?: number }): SearchDishesOutput {
  const keywords = queryTokens(args.query);
  let result;
  try {
    result = searchCards(catalog.cards, { keywords, tags: args.tags ?? [], excludeTags: args.excludeTags ?? [], limit: args.limit ?? 5 });
  } catch (error) {
    // Existing searchCards rejects invented tag ids; surface that as a normal MCP tool error.
    if (error instanceof Error) throw new McpToolError(error.message);
    throw error;
  }
  const items = result.items.map((row) => ({
    // compactCard is the same factual summary used by the homepage Agent's search_menu observation.
    dish: compactCard(row.card) as unknown as McpCompactDish,
    score: row.score,
    matchedTags: row.matchedTags,
    matchedTerms: row.matchedTerms,
  }));
  return {
    mode: catalog.mode,
    query: args.query?.trim() || null,
    totalEligible: result.totalEligible,
    totalMatched: result.totalMatched,
    returned: result.returned,
    usedTags: result.usedTags,
    usedKeywords: result.usedKeywords,
    items,
    note: result.note,
    notice: MCP_OUTPUT_NOTICE,
  };
}

export function getDishFromCatalog(catalog: McpCatalog, dishId: string): GetDishOutput {
  const card = catalog.cards.find((row) => row.dishId === dishId);
  if (!card) throw new McpToolError(`当前 ${catalog.mode} 菜单没有 dishId「${dishId}」；只能查询 search_dishes 返回的真实 ID。`);
  const { searchText: _internalSearchText, ...dish } = card;
  return { mode: catalog.mode, dish, notice: MCP_OUTPUT_NOTICE };
}

export async function listCanteens(args: { mode: McpMode }) { return listCanteensFromCatalog(await loadMcpCatalog(args.mode)); }
export async function listTags(args: { mode: McpMode; kind?: KnowledgeTagKind }) { return listTagsFromCatalog(await loadMcpCatalog(args.mode), args.kind); }
export async function searchDishes(args: { mode: McpMode; query?: string; tags?: string[]; excludeTags?: string[]; limit?: number }) {
  return searchDishesFromCatalog(await loadMcpCatalog(args.mode), args);
}
export async function getDish(args: { mode: McpMode; dishId: string }) { return getDishFromCatalog(await loadMcpCatalog(args.mode), args.dishId); }
