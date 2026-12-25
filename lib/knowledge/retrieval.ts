import { AppError } from "../errors";
import type { DishEvidenceCard, KnowledgeTagKind } from "./tags";

/**
 * Sparse, dependency-free hybrid retrieval over evidence cards.
 *
 * 1. structured hard filters happen before this module (filterMenu);
 * 2. tag ids narrow the pool (AND semantics);
 * 3. Chinese character n-gram BM25 ranks the remaining cards;
 * 4. every returned card keeps the tags it can legitimately cite.
 *
 * This is deliberately not called a vector RAG: there is no embedding model
 * here. It is the retrieval layer that an Agent can call as a tool.
 */

export type SearchArgs = {
  keywords?: string[];
  tags?: string[];
  excludeTags?: string[];
  limit?: number;
};

export type RetrievedCard = {
  card: DishEvidenceCard;
  score: number;
  matchedTags: string[];
  matchedTerms: string[];
};

export type SearchResult = {
  totalEligible: number;
  totalMatched: number;
  returned: number;
  usedTags: string[];
  usedKeywords: string[];
  items: RetrievedCard[];
  note: string;
};

export type VocabularyEntry = { id: string; kind: KnowledgeTagKind; label: string; count: number; subjective: boolean };

const TAG_KIND_ORDER: KnowledgeTagKind[] = ["category", "subcategory", "spice", "price", "ingredient", "taste"];

// Function words are dropped only as single characters; two-character words
// such as 不辣 keep their bigram, and food characters like 面/饭/汤 stay.
const STOP_UNIGRAMS = new Set(
  "的了吗呢啊我你想要吃喝点一些个份和或太很最不好没有来这那是就都也还给我吧呀嘛能可以别".split(""),
);

const HAN = /\p{Script=Han}+/gu;
const ASCII = /[a-z0-9]+/g;

export function tokenize(text: string): string[] {
  const normalized = text.normalize("NFKC").toLowerCase();
  const out: string[] = [];
  for (const match of normalized.matchAll(HAN)) {
    const run = match[0];
    for (const ch of run) if (!STOP_UNIGRAMS.has(ch)) out.push(ch);
    for (let i = 0; i + 1 < run.length; i++) out.push(run.slice(i, i + 2));
    if (run.length >= 2 && run.length <= 8) out.push(run);
  }
  for (const match of normalized.matchAll(ASCII)) {
    if (match[0].length >= 2) out.push(match[0]);
  }
  return out;
}

type ExpansionRule = { when: RegExp; add: string[]; unless?: RegExp };

// Soft query expansion only. These words influence recall/ranking; they never
// create facts, tags, or hard constraints. A hit still has to come from the
// candidate's real name/category/labels.
const EXPANSIONS: ExpansionRule[] = [
  { when: /甜/, add: ["甜品", "奶茶", "果茶", "果汁", "西米露", "布丁", "圣代", "杨枝甘露", "酒酿"], unless: /不甜|别太甜|少甜|不要太甜/ },
  { when: /喝|饮|解渴|润|奶茶|咖啡|茶/, add: ["饮品", "奶茶", "果茶与茶饮", "咖啡", "乳饮豆饮", "水与汽水", "果汁", "酸梅汤", "豆浆", "奶昔"] },
  { when: /热乎|热的|暖胃|暖和|暖暖|汤/, add: ["汤羹", "汤", "粥", "砂锅", "煲", "面", "馄饨", "水饺"] },
  { when: /饱|顶饱|扛饿|正餐|主食/, add: ["主食", "米饭餐", "面粉米线", "饺子", "汉堡", "粥", "炒饭", "包点卷饼", "烤冷面"] },
  { when: /清淡|解腻|不油|少油|爽口/, add: ["汤羹", "粥", "偏淡", "果茶与茶饮", "水与汽水"], unless: /不清淡/ },
  { when: /面|粉|米线/, add: ["面粉米线", "炒面", "炒粉", "米线", "馄饨"], unless: /不想吃面|不要面|不吃面/ },
  { when: /饭/, add: ["米饭餐", "炒饭", "盖浇", "炒饭"] },
  { when: /饺|馄饨/, add: ["饺子", "馄饨"] },
  { when: /小吃|解馋|零嘴|随便垫垫/, add: ["配菜小吃", "鸡肉小吃", "串与肠", "薯条", "面筋", "包点卷饼"] },
  { when: /辣/, add: ["辣味", "香辣", "辣子", "辣堡"], unless: /不辣|不要辣|不能吃辣|怕辣|别太辣|微辣/ },
  { when: /性价比|实惠|便宜|省钱/, add: ["性价比高"] },
  { when: /高蛋白|增肌|补充蛋白/, add: ["鸡蛋", "卤蛋", "豆腐", "豆浆", "牛奶", "豆奶", "鸡"] },
  { when: /暖胃|养胃|清淡/, add: ["粥", "汤羹"] },
];

function expandQuery(keywords: string[]) {
  const query = keywords.join(" ");
  const added: string[] = [];
  for (const rule of EXPANSIONS) {
    if (!rule.when.test(query)) continue;
    if (rule.unless?.test(query)) continue;
    added.push(...rule.add);
  }
  return added;
}

function normalizeTagKey(value: string) {
  return value.normalize("NFKC").trim();
}

function resolveRequestedTags(cards: DishEvidenceCard[], requested: string[]) {
  const idMap = new Map<string, string>();
  const labelMap = new Map<string, string | null>();
  for (const card of cards) {
    for (const tag of card.tags) {
      idMap.set(tag.id.toLowerCase(), tag.id);
      const labelKey = tag.label.normalize("NFKC").trim().toLowerCase();
      if (!labelMap.has(labelKey)) labelMap.set(labelKey, tag.id);
      else if (labelMap.get(labelKey) !== tag.id) labelMap.set(labelKey, null);
    }
  }
  const unknown: string[] = [];
  const ids: string[] = [];
  for (const raw of requested) {
    const key = normalizeTagKey(raw);
    const byId = idMap.get(key.toLowerCase());
    if (byId) {
      if (!ids.includes(byId)) ids.push(byId);
      continue;
    }
    const byLabel = labelMap.get(key.toLowerCase());
    if (byLabel) {
      if (!ids.includes(byLabel)) ids.push(byLabel);
      continue;
    }
    unknown.push(raw);
  }
  if (unknown.length) {
    throw new AppError(400, `未知标签：${unknown.join("、")}。请先调用 list_tags 获取可用 tag id，不要自行编造标签。`);
  }
  return ids;
}

export function getVocabulary(cards: DishEvidenceCard[]): VocabularyEntry[] {
  const counts = new Map<string, VocabularyEntry>();
  for (const card of cards) {
    for (const tag of card.tags) {
      const row = counts.get(tag.id);
      if (row) row.count += 1;
      else counts.set(tag.id, { id: tag.id, kind: tag.kind, label: tag.label, count: 1, subjective: tag.subjective });
    }
  }
  return [...counts.values()].sort(
    (a, b) =>
      TAG_KIND_ORDER.indexOf(a.kind) - TAG_KIND_ORDER.indexOf(b.kind) ||
      b.count - a.count ||
      a.label.localeCompare(b.label, "zh-CN") ||
      a.id.localeCompare(b.id),
  );
}

type Doc = { card: DishEvidenceCard; tf: Map<string, number>; length: number };

function makeDoc(card: DishEvidenceCard): Doc {
  const tokens = tokenize(card.searchText);
  const tf = new Map<string, number>();
  for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
  return { card, tf, length: tokens.length };
}

export function searchCards(cards: DishEvidenceCard[], rawArgs: SearchArgs = {}): SearchResult {
  const keywords = [...new Set((rawArgs.keywords || []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 8);
  const requestedTags = resolveRequestedTags(cards, (rawArgs.tags || []).map(String));
  const excludedTags = new Set(resolveRequestedTags(cards, (rawArgs.excludeTags || []).map(String)));
  const limit = Math.max(1, Math.min(12, Math.floor(rawArgs.limit ?? 8)));

  let pool = cards.filter((card) => requestedTags.every((id) => card.tags.some((t) => t.id === id)));
  if (excludedTags.size) pool = pool.filter((card) => !card.tags.some((t) => excludedTags.has(t.id)));

  const weights = new Map<string, number>();
  for (const keyword of keywords) {
    for (const token of tokenize(keyword)) weights.set(token, Math.max(weights.get(token) ?? 0, 1));
  }
  const expansions = expandQuery(keywords);
  for (const term of expansions) {
    for (const token of tokenize(term)) {
      if (!weights.has(token)) weights.set(token, 0.6);
    }
  }

  const docs = pool.map(makeDoc);
  const N = docs.length;
  const avgdl = N ? docs.reduce((sum, d) => sum + d.length, 0) / N : 0;
  const df = new Map<string, number>();
  for (const token of weights.keys()) {
    let count = 0;
    for (const doc of docs) if (doc.tf.has(token)) count++;
    df.set(token, count);
  }
  const k1 = 1.2;
  const b = 0.75;
  const scored: RetrievedCard[] = [];
  for (const doc of docs) {
    let score = 0;
    const matchedTerms: string[] = [];
    for (const [token, weight] of weights) {
      const tf = doc.tf.get(token) || 0;
      if (!tf) continue;
      const docsWithToken = df.get(token) || 0;
      const idf = Math.log(1 + (N - docsWithToken + 0.5) / (docsWithToken + 0.5));
      const norm = 1 - b + b * (avgdl ? doc.length / avgdl : 1);
      score += weight * idf * ((tf * (k1 + 1)) / (tf + k1 * norm));
      matchedTerms.push(token);
    }
    // If the caller supplied any soft text, require at least one real overlap.
    if (weights.size > 0 && !matchedTerms.length) continue;
    scored.push({
      card: doc.card,
      score: Math.round(score * 1000) / 1000,
      matchedTags: requestedTags,
      matchedTerms: matchedTerms
        .sort((x, y) => (weights.get(y) || 0) - (weights.get(x) || 0) || x.localeCompare(y, "zh-CN"))
        .slice(0, 8),
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.card.priceCents ?? Number.MAX_SAFE_INTEGER) - (b.card.priceCents ?? Number.MAX_SAFE_INTEGER) ||
      a.card.dishId.localeCompare(b.card.dishId),
  );
  const items = scored.slice(0, limit);
  const note = items.length
    ? `从 ${cards.length} 道可规划菜中筛出 ${scored.length} 道，按相关性返回前 ${items.length} 道。`
    : keywords.length || requestedTags.length
      ? "没有同时命中这些条件的菜品；可以少用一个标签、换关键词，或如实说明凑不齐。"
      : "当前没有可检索的菜品。";
  return {
    totalEligible: cards.length,
    totalMatched: scored.length,
    returned: items.length,
    usedTags: requestedTags,
    usedKeywords: keywords,
    items,
    note,
  };
}
