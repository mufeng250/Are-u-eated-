import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ZodError } from "zod";
import { toCents, yuan } from "../commerce-types";
import { AppError } from "../errors";
import { categoryLabels, type MealCategory } from "../meal-types";
import type { MenuItem } from "../types";
import { buildRerankPrompt, VISION_TAG_PROMPT } from "./prompts";
import { coarseRecall, hitConfidenceThreshold, type VisualCandidate } from "./retrieval";
import { rerankResponseSchema, visionObservationSchema, type VisionDishHit, type VisionObservedView, type VisionSearchResponse } from "./schema";

export type VisionModelCall = (system: string, user: string, image: string, signal?: AbortSignal) => Promise<unknown>;
export type ImageLoader = (imageUrl: string) => Promise<Buffer | null>;

const MAX_CANDIDATES = 16;
const COLS = 4, TILE_W = 180, TILE_H = 150, GAP = 8;

/** Read a served reference photo from public/ only; never accepts external or traversal URLs. */
export async function loadLocalMenuImage(imageUrl: string): Promise<Buffer | null> {
  if (!imageUrl.startsWith("/menu-photos/")) return null;
  const publicDir = path.resolve(process.cwd(), "public");
  const target = path.resolve(publicDir, `.${imageUrl}`);
  if (!target.startsWith(publicDir + path.sep)) return null;
  try { return await fs.readFile(target); } catch { return null; }
}

function badgeSvg(label: string, query = false) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="38" height="26"><rect x="0" y="0" width="38" height="26" rx="7" fill="${query ? "#d43830" : "#342b24"}" fill-opacity="0.92"/><text x="19" y="19" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700" fill="#ffffff">${label}</text></svg>`);
}

function fitTile(buffer: Buffer) {
  return sharp(buffer).rotate().resize({ width: TILE_W - 8, height: TILE_H - 8, fit: "contain", background: "#fbf7f1" }).jpeg({ quality: 82 }).toBuffer();
}

/** Compose the query (Q) and candidate reference photos (1..N) into one labelled contact sheet for the single-image vision call. */
export async function buildContactSheet(queryJpeg: Buffer, candidates: Buffer[]): Promise<Buffer> {
  return composeSheet(await fitTile(queryJpeg), await Promise.all(candidates.map(fitTile)));
}

async function composeSheet(queryJpeg: Buffer, candidates: Buffer[]) {
  const total = 1 + candidates.length;
  const rows = Math.ceil(total / COLS);
  const width = COLS * TILE_W + (COLS + 1) * GAP;
  const height = rows * TILE_H + (rows + 1) * GAP;
  const composites: { input: Buffer; left: number; top: number }[] = [];
  const tiles = [{ buffer: queryJpeg, label: "Q", query: true }, ...candidates.map((buffer, index) => ({ buffer, label: String(index + 1), query: false }))];
  for (const [index, tile] of tiles.entries()) {
    const row = Math.floor(index / COLS), col = index % COLS;
    const left = GAP + col * (TILE_W + GAP), top = GAP + row * (TILE_H + GAP);
    composites.push({ input: tile.buffer, left: left + 4, top: top + 4 });
    composites.push({ input: badgeSvg(tile.label, tile.query), left: left + 6, top: top + 6 });
  }
  return sharp({ create: { width, height, channels: 3, background: "#f0e8dd" } }).composite(composites).jpeg({ quality: 82 }).toBuffer();
}

async function structuredCall<T>(schema: { parse: (data: unknown) => T }, model: VisionModelCall, system: string, user: string, image: string, signal?: AbortSignal): Promise<T> {
  let last: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    throwIfAborted(signal);
    const raw = await model(system, user, image, signal);
    throwIfAborted(signal);
    try {
      return schema.parse(raw);
    } catch (error) {
      last = error;
      if (!(error instanceof ZodError)) throw error;
    }
  }
  console.warn("[vision-search] structured response validation failed", last instanceof ZodError ? last.issues.slice(0, 5).map((i) => `${i.path.join(".")}:${i.message}`).join(" | ") : "unknown");
  throw new AppError(502, "视觉模型返回的格式不稳定，请重试或换一个支持图片输入/JSON输出的模型。");
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function observedView(o: ReturnType<typeof visionObservationSchema.parse>): VisionObservedView {
  return { isFood: o.isFood, isSingleDish: o.isSingleDish, category: o.category, subcategories: o.subcategories, ingredients: o.ingredients, cooking: o.cooking, colors: o.colors, confidence: o.confidence, uncertain: o.uncertain };
}

function emptyStats(started: number, stage1Ms = 0, recallMs = 0, stage2Ms = 0) {
  return { stage1Ms, recallMs, stage2Ms, totalMs: Date.now() - started };
}

function dishPriceLabel(dish: MenuItem) {
  const cents = toCents(dish.price);
  return cents === null ? "价格待核实" : `¥${yuan(cents)}`;
}

export type FindSimilarInput = {
  menu: MenuItem[];
  /** Normalized JPEG bytes of the user's uploaded photo. */
  queryJpeg: Buffer;
  model: VisionModelCall;
  signal?: AbortSignal;
  imageLoader?: ImageLoader;
  maxCandidates?: number;
};

/**
 * Two-stage visual dish search:
 * 1) VLM extracts controlled visual tags from the user photo;
 * 2) deterministic coarse recall narrows the live menu;
 * 3) VLM visually compares Q against reference photos of only that shortlist;
 * 4) program maps candidate indices back to real menu IDs and refuses when not close enough.
 */
export async function findSimilarDishes(input: FindSimilarInput): Promise<VisionSearchResponse> {
  const started = Date.now();
  const { menu, queryJpeg, model, signal } = input;
  const queryDataUrl = `data:image/jpeg;base64,${queryJpeg.toString("base64")}`;

  const stage1Started = Date.now();
  const observation = await structuredCall(visionObservationSchema, model, VISION_TAG_PROMPT, "请看这张用户上传的图片，只输出受控视觉标签 JSON。", queryDataUrl, signal);
  const stage1Ms = Date.now() - stage1Started;
  const observed = observedView(observation);

  if (!observation.isFood) {
    return { status: "not_found", code: "not_food", reason: "这张图片里没有识别到可检索的菜品或饮品。请上传光线充足、主体清楚的单份菜品照片。", observed, candidateCount: 0, rerankedCount: 0, matches: [], stats: emptyStats(started, stage1Ms) };
  }
  if (!observation.isSingleDish) {
    return { status: "not_found", code: "multiple_dishes", reason: "图片里似乎有多份菜或多个主体，无法可靠锁定单个菜品。请裁切出一份主体菜品后再试。", observed, candidateCount: 0, rerankedCount: 0, matches: [], stats: emptyStats(started, stage1Ms) };
  }
  if (observation.confidence.overall < 0.22 || (!observation.subcategories.length && !observation.ingredients.length && !observation.cooking.length)) {
    return { status: "not_found", code: "unclear_image", reason: "图片太模糊、主体太小或遮挡较多，无法提取稳定的视觉特征。请换一张正对菜品、光线更清楚的照片。", observed, candidateCount: 0, rerankedCount: 0, matches: [], stats: emptyStats(started, stage1Ms) };
  }

  const recallStarted = Date.now();
  const recall = coarseRecall(menu, observation, Math.min(MAX_CANDIDATES, input.maxCandidates ?? MAX_CANDIDATES));
  const loader = input.imageLoader ?? loadLocalMenuImage;
  const loadedPairs = await Promise.all(recall.candidates.map(async (candidate) => {
    try {
      const buffer = await loader(candidate.dish.image_url);
      // Decode before numbering, so one broken photo cannot invalidate other matches.
      return buffer ? { candidate, buffer: await fitTile(buffer) } : null;
    } catch { return null; }
  }));
  throwIfAborted(signal);
  const loaded = loadedPairs.filter((row): row is { candidate: VisualCandidate; buffer: Buffer } => !!row);
  if (!loaded.length) {
    return { status: "not_found", code: "no_close_match", reason: "这张图能提取出标签，但没有匹配到带有真实参考照片的候选菜品；为避免瞎猜，本次不返回菜品卡片。", observed, candidateCount: recall.candidates.length, rerankedCount: 0, matches: [], stats: emptyStats(started, stage1Ms, Date.now() - recallStarted) };
  }
  let sheet: Buffer;
  try { sheet = await composeSheet(await fitTile(queryJpeg), loaded.map((row) => row.buffer)); }
  catch { throw new AppError(502, "候选菜品参考图处理失败，请稍后重试。"); }
  const recallMs = Date.now() - recallStarted;

  const stage2Started = Date.now();
  const rerank = await structuredCall(rerankResponseSchema, model, buildRerankPrompt(observation, loaded.length), "这是由用户图Q与候选参考图1..N按顺序拼成的对照图。只输出视觉复核 JSON，不要输出候选菜名或ID。", `data:image/jpeg;base64,${sheet.toString("base64")}`, signal);
  const stage2Ms = Date.now() - stage2Started;

  const byIndex = new Map<number, (typeof rerank.matches)[number]>();
  for (const row of rerank.matches) if (row.candidate >= 1 && row.candidate <= loaded.length && !byIndex.has(row.candidate)) byIndex.set(row.candidate, row);
  const accepted = [...byIndex.values()]
    .filter((row) => hitConfidenceThreshold(row.verdict, row.confidence))
    .sort((a, b) => (a.verdict === b.verdict ? b.confidence - a.confidence : a.verdict === "same_or_very_close" ? -1 : 1))
    .slice(0, 3);
  if (!rerank.closeEnough || !accepted.length) {
    const reason = rerank.reason?.trim() || "视觉复核认为候选都只是同类外观或差异明显，达不到“相近菜品”的标准。";
    return { status: "not_found", code: "no_close_match", reason, observed, candidateCount: recall.candidates.length, rerankedCount: loaded.length, matches: [], stats: { stage1Ms, recallMs, stage2Ms, totalMs: Date.now() - started } };
  }

  const matches: VisionDishHit[] = accepted.map((row) => {
    const dish = loaded[row.candidate - 1].candidate.dish;
    return {
      dishId: dish.id,
      name: dish.name,
      canteen: dish.canteen,
      location: dish.location ?? null,
      priceLabel: dishPriceLabel(dish),
      imageUrl: dish.image_url,
      categoryLabel: dish.category && dish.category !== "unknown" ? categoryLabels[dish.category as MealCategory] ?? "待分类" : "待分类",
      subcategory: dish.subcategory ?? null,
      similarity: row.verdict as "same_or_very_close" | "similar",
      confidence: row.confidence,
      samePoints: row.samePoints,
      differences: row.differences,
    };
  });
  return {
    status: "found",
    reason: rerank.reason?.trim() || "视觉复核找到了相近菜品；仅为外观相近候选，不代表同款或已核实事实。",
    observed,
    candidateCount: recall.candidates.length,
    rerankedCount: loaded.length,
    matches,
    stats: { stage1Ms, recallMs, stage2Ms, totalMs: Date.now() - started },
  };
}
