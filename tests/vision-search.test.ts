import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { buildContactSheet, findSimilarDishes, type VisionModelCall } from "@/lib/vision-search/service";
import { coarseRecall } from "@/lib/vision-search/retrieval";
import { visionObservationSchema } from "@/lib/vision-search/schema";
import { dish } from "./agent-fixtures";

const menu = [
  dish({ id: "v-chicken-rice", name: "香菇滑鸡饭", category: "main", subcategory: "米饭餐", category_verified: true, price: 14, canteen: "本部南区", location: "食堂1楼 · 包子叔叔", image_url: "/menu-photos/chicken.jpg", image_source: "test" }),
  dish({ id: "v-beef-noodle", name: "红烧牛肉面", category: "main", subcategory: "面粉米线", category_verified: true, price: 15, canteen: "本部北区", location: "食堂2楼 · 面馆", image_url: "/menu-photos/beef.jpg" }),
  dish({ id: "v-egg-rice", name: "番茄鸡蛋盖浇饭", category: "main", subcategory: "米饭餐", category_verified: true, price: 12, canteen: "本部南区", location: "食堂1楼 · 盖浇饭", image_url: "/menu-photos/egg.jpg" }),
  dish({ id: "v-milk-tea", name: "珍珠奶茶", category: "drink", subcategory: "奶茶", category_verified: true, price: 8, canteen: "本部北区", location: "商业街 · 古茗", image_url: "/menu-photos/tea.jpg" }),
  dish({ id: "v-no-photo", name: "没有参考照的炒饭", category: "main", subcategory: "炒饭", category_verified: true, price: 10, canteen: "本部南区", location: "食堂1楼", image_url: undefined }),
];

const chickenRiceObservation = visionObservationSchema.parse({
  isFood: true, isSingleDish: true, category: "main", subcategories: ["米饭餐"], ingredients: ["鸡肉", "菌菇", "米面主食"], cooking: ["炒", "卤/酱"], colors: ["棕色"],
  confidence: { overall: 0.9, subcategory: 0.88, ingredients: 0.72, cooking: 0.6 }, uncertain: ["看不清是否含青椒"],
});

async function tinyJpeg(color: string) {
  return sharp({ create: { width: 48, height: 36, channels: 3, background: color } }).jpeg({ quality: 80 }).toBuffer();
}

describe("vision search: controlled tags -> coarse recall -> visual rerank", () => {
  it("coarse recall uses additive controlled tags, excludes no-photo/options, and ranks chicken rice first", () => {
    const recall = coarseRecall(menu, chickenRiceObservation, 16);
    expect(recall.candidates.length).toBeGreaterThan(0);
    expect(recall.candidates.every((row) => row.dish.image_url)).toBe(true);
    expect(recall.candidates.map((row) => row.dish.id)).not.toContain("v-no-photo");
    expect(recall.candidates[0].dish.id).toBe("v-chicken-rice");
    expect(recall.candidates[0].matched.join(" ")).toContain("细类:米饭餐");
    expect(recall.candidates[0].matched.join(" ")).toContain("食材:鸡肉");
    expect(recall.candidates[0].score).toBeGreaterThan(recall.candidates.find((row) => row.dish.id === "v-milk-tea")?.score ?? 0);
  });

  it("builds one labelled contact sheet: Q first, then candidates 1..N", async () => {
    const sheet = await buildContactSheet(await tinyJpeg("#cc3333"), [await tinyJpeg("#33aa55"), await tinyJpeg("#3344cc")]);
    const meta = await sharp(sheet).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(760); // 4 cols * 180 + 5 gaps * 8
    expect(meta.height).toBe(166); // 1 row for Q + 2 candidates because total 3 <= 4 cols: 150 + 2*8
  });

  it("returns only visually accepted real dishes and maps candidate index back to menu ID", async () => {
    const calls: { system: string; user: string; image: string }[] = [];
    const model: VisionModelCall = vi.fn(async (system, user, image) => {
      calls.push({ system, user, image });
      if (calls.length === 1) return chickenRiceObservation;
      return { closeEnough: true, topPick: 1, reason: "都是棕酱鸡肉配米饭，外观高度相近。", matches: [
        { candidate: 1, verdict: "similar", confidence: 0.82, samePoints: ["棕酱鸡肉", "米饭主体"], differences: ["候选配菜种类看不清"] },
        { candidate: 3, verdict: "loosely_related", confidence: 0.4, samePoints: ["都是米饭"], differences: ["主食材不同"] },
      ] };
    });
    const loader = vi.fn(async (url: string) => tinyJpeg(url.includes("chicken") ? "#aa6633" : "#dddddd"));
    const result = await findSimilarDishes({ menu, queryJpeg: await tinyJpeg("#bb5522"), model, imageLoader: loader });
    expect(calls).toHaveLength(2);
    expect(calls[0].system).toContain("不要输出具体菜名");
    expect(calls[0].image).toMatch(/^data:image\/jpeg;base64,/);
    expect(calls[1].system).toContain("带数字 1 到 3");
    expect(calls[1].system).not.toContain("香菇滑鸡饭");
    expect(calls[1].image).toMatch(/^data:image\/jpeg;base64,/);
    expect(result.status).toBe("found");
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({ dishId: "v-chicken-rice", name: "香菇滑鸡饭", canteen: "本部南区", location: "食堂1楼 · 包子叔叔", priceLabel: "¥14", imageUrl: "/menu-photos/chicken.jpg", similarity: "similar", confidence: 0.82 });
    expect(result.matches[0].samePoints).toContain("棕酱鸡肉");
    expect(result.observed?.subcategories).toEqual(["米饭餐"]);
    expect(result.observed?.uncertain).toEqual(["看不清是否含青椒"]);
    expect(result.rerankedCount).toBe(3);
    expect(loader).toHaveBeenCalledWith("/menu-photos/chicken.jpg");
  });

  it("skips a corrupt reference and renumbers remaining photos before reranking", async () => {
    const jpeg = await tinyJpeg("#bd5511");
    const model = vi.fn().mockResolvedValueOnce(chickenRiceObservation).mockResolvedValueOnce({
      closeEnough: true, topPick: 1, reason: "可见米饭",
      matches: [{ candidate: 1, verdict: "similar", confidence: 0.81, samePoints: ["米饭"], differences: [] }],
    });
    const result = await findSimilarDishes({
      menu: [menu[0], menu[2]], queryJpeg: jpeg, model,
      imageLoader: async (url) => url.includes("chicken") ? Buffer.from("broken") : jpeg,
    });
    expect(result.rerankedCount).toBe(1);
    expect(result.matches[0]?.dishId).toBe("v-egg-rice");
  });

  it("returns honest not_found when visual rerank says only loosely related or below threshold", async () => {
    let call = 0;
    const model: VisionModelCall = async () => {
      call++;
      if (call === 1) return chickenRiceObservation;
      return { closeEnough: true, topPick: 1, reason: "只是都是饭，不能确认相近。", matches: [{ candidate: 1, verdict: "similar", confidence: 0.42, samePoints: ["都是米饭"], differences: ["主菜明显不同"] }] };
    };
    const result = await findSimilarDishes({ menu, queryJpeg: await tinyJpeg("#bb5522"), model, imageLoader: async () => tinyJpeg("#777777") });
    expect(call).toBe(2);
    expect(result.status).toBe("not_found");
    expect(result.code).toBe("no_close_match");
    expect(result.matches).toEqual([]);
    expect(result.reason).toContain("只是都是饭");
  });

  it("rejects non-food and multi-dish images after stage 1 without calling the reranker", async () => {
    const nonFood: VisionObservationInput = { isFood: false, isSingleDish: false, reason: "像是桌面截图", category: "unknown", subcategories: [], ingredients: [], cooking: [], colors: [], confidence: { overall: 0.9, subcategory: 0.5, ingredients: 0.4, cooking: 0.4 }, uncertain: [] };
    const model1: VisionModelCall = vi.fn(async () => nonFood);
    const r1 = await findSimilarDishes({ menu, queryJpeg: await tinyJpeg("#ffffff"), model: model1, imageLoader: async () => null });
    expect(r1.status).toBe("not_found");
    expect(r1.code).toBe("not_food");
    expect(r1.matches).toEqual([]);
    expect(model1).toHaveBeenCalledTimes(1);

    const multi = { ...chickenRiceObservation, isSingleDish: false };
    const model2: VisionModelCall = vi.fn(async () => multi);
    const r2 = await findSimilarDishes({ menu, queryJpeg: await tinyJpeg("#ffffff"), model: model2, imageLoader: async () => null });
    expect(r2.code).toBe("multiple_dishes");
    expect(r2.reason).toContain("裁切");
    expect(model2).toHaveBeenCalledTimes(1);
  });

  it("never accepts an invented or out-of-range candidate index even if the model claims high confidence", async () => {
    let call = 0;
    const model: VisionModelCall = async () => {
      call++;
      if (call === 1) return chickenRiceObservation;
      return { closeEnough: true, topPick: 15, reason: "乱报编号", matches: [{ candidate: 15, verdict: "same_or_very_close", confidence: 0.99, samePoints: ["假"], differences: [] }] };
    };
    const result = await findSimilarDishes({ menu, queryJpeg: await tinyJpeg("#bb5522"), model, imageLoader: async () => tinyJpeg("#777777") });
    expect(result.status).toBe("not_found");
    expect(result.matches).toEqual([]);
  });
});

type VisionObservationInput = Parameters<typeof visionObservationSchema.parse>[0];
