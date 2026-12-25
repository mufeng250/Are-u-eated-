import { describe, expect, it } from "vitest";
import { classifyNameSpice, extractScopedSpicePhrases, matchesSpicePolicy, spiceSourceOf, withSpiceEvidence } from "@/lib/spice";
import { filterMenu, mergeExtracted, parseLocal } from "@/lib/engine";
import { judgeProposal } from "@/lib/agent/judge";
import { runMealAgent } from "@/lib/agent/loop";
import { buildAgentToolContext } from "@/lib/agent/tools";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { defaultConstraints, type Constraints } from "@/lib/types";
import { dish, testMenu } from "./agent-fixtures";

const menu = testMenu();
const cards = buildEvidenceCards(menu, { mode: "live" });

function scoped(overrides: Partial<Constraints> = {}): Constraints {
  return { ...structuredClone(defaultConstraints), budget: 40, spice: "any", spiceByCategory: { main: "hot" }, ...overrides };
}

describe("provincial name-only spice judgement (provisional, pending human review)", () => {
  it("marks hot dishes from clear chili cues and culinary name semantics", () => {
    const hotNames = ["麻辣毛雪旺➕米饭", "麻辣拌（香辣味）三荤两素", "网红剁椒面", "泡椒鸡杂面", "毛血旺", "水煮肉片➕米饭", "水煮鱼", "重庆小面", "烤冷面火鸡面生菜里脊", "小炒黄牛肉➕两时菜➕米饭"];
    for (const name of hotNames) {
      const j = classifyNameSpice(name);
      expect(j.level, name).toBe("hot");
      expect(j.provisional).toBe(true);
      expect(j.reason).toBeTruthy();
    }
    expect(classifyNameSpice("香辣鸡腿堡").confidence).toBe("explicit");
    expect(classifyNameSpice("水煮鱼").confidence).toBe("heuristic");
    expect(classifyNameSpice("水煮鱼").reason).toContain("水煮");
  });

  it("completes mild / not-spicy labels by name semantics without misreading pepper-like words", () => {
    expect(classifyNameSpice("麻辣烫（骨汤微辣）五荤六素").level).toBe("mild");
    expect(classifyNameSpice("麻辣烫（骨汤清汤不辣）四荤五素").level).toBe("none");
    expect(classifyNameSpice("墨西哥鸡肉卷（不辣）").level).toBe("none");
    // Names whose common style is mildly spicy / possibly mild → provisional mild.
    for (const name of ["上海辣肉面", "甜辣鸭翅根饭", "椒麻鸡丝面", "椒麻鸡肉饭", "藤椒鸡丁", "鱼香肉丝包", "宫保鸡丁饭", "回锅肉+米饭", "农家小炒肉", "小炒肉饭", "小炒鸡", "生炒鸡块", "青椒肉丝饭", "尖椒肥肠饭", "酸汤肥牛➕米饭", "酸汤小酥肉", "陕西油泼面", "岐山臊子面", "老坛酸菜牛肉面", "柠檬手撕鸡+饭+菜", "黑臭豆腐", "麻辣拌（麻酱味）四荤五素"]) {
      const j = classifyNameSpice(name);
      expect(j.level, name).toBe("mild");
      expect(j.confidence, name).toBe("semantic");
    }
    // Common non-spicy dishes / drinks / desserts are completed as provisional none from name semantics.
    for (const name of ["水煮蛋", "水煮鸡胸肉饭", "黑椒鸡块", "生椰抹茶麻薯", "草莓奶麻薯", "黑芝麻汤圆", "鸡丝麻酱面", "番茄鸡蛋面", "白米饭", "红烧肉"]) {
      const j = classifyNameSpice(name);
      expect(j.level, name).toBe("none");
      expect(j.confidence, name).toBe("semantic");
      expect(j.provisional, name).toBe(true);
    }
    expect(classifyNameSpice("麻辣烫（番茄味）五荤六素").level).toBe("none");
    expect(classifyNameSpice("麻辣烫（番茄味）五荤六素").reason).toContain("番茄");
  });

  it("treats mixed spicy / non-spicy SKUs by their spicy component", () => {
    expect(classifyNameSpice("不辣鸡肉卷＋香辣鸡翅")).toMatchObject({ level: "hot", confidence: "strong" });
    expect(classifyNameSpice("不辣鸡肉卷＋香辣鸡翅").reason).toContain("混合 SKU");
  });

  it("only generic self-select combos stay untagged, because they have no single dish identity", () => {
    for (const name of ["超值自选四件套", "超值自选三件套B", "一荤两素", "两荤两素", "两素双拼（一样半份）", "实惠双拼", "轻享双拼", "任意双拼（一样半份）"]) {
      const j = classifyNameSpice(name);
      expect(j.level, name).toBeNull();
      expect(j.confidence, name).toBe("uncertain");
      expect(j.provisional, name).toBe(true);
      expect(j.reason, name).toBeTruthy();
    }
    expect(classifyNameSpice("超值自选四件套").reason).toContain("自选");
  });

  it("records name inference as provisional name source, never as a declared menu label", () => {
    const inferred = withSpiceEvidence(dish({ id: "n1", name: "水煮肉片➕米饭" }));
    expect(inferred.spice).toBe("hot");
    expect(inferred.spice_source).toBe("name");
    expect(spiceSourceOf(inferred)).toBe("name");
    expect(spiceSourceOf(dish({ id: "declared", name: "自报辣菜", spice: "hot" }))).toBe("declared");
    const card = cards.find((c) => c.dishId === "d-pepper")!;
    expect(card.spiceSource).toBe("name");
    const tag = card.tags.find((t) => t.id === "spice:mild")!;
    expect(tag.source).toBe("name");
    expect(tag.provisional).toBe(true);
    expect(tag.evidence).toContain("菜名初标（待人工审查）");
    expect(tag.evidence).not.toContain("菜单字段明确标注");
  });
});

describe("per-category spice policy: 主食要辣，其他不限", () => {
  it("extracts clause-local spice wishes without turning them into a global rule", () => {
    expect(extractScopedSpicePhrases("主食要辣的，其他不限").spiceByCategory).toEqual({ main: "hot" });
    const parsed = parseLocal("40元以内，主食要辣的，其他不做限制", defaultConstraints);
    expect(parsed.budget).toBe(40);
    expect(parsed.spice).toBe("any");
    expect(parsed.spiceByCategory).toEqual({ main: "hot" });
    const two = parseLocal("主食微辣，饮料不要辣", defaultConstraints);
    expect(two.spice).toBe("any");
    expect(two.spiceByCategory).toEqual({ main: "mild", drink: "none" });
    expect(parseLocal("全部都要辣", defaultConstraints)).toMatchObject({ spice: "hot" });
    const mixedGlobal = parseLocal("整餐不辣，但主食要辣", defaultConstraints);
    expect(mixedGlobal.spice).toBe("none");
    expect(mixedGlobal.spiceByCategory).toEqual({ main: "hot" });
  });

  it("merges extracted policies conservatively: UI/base restrictions win over model relaxations", () => {
    const base = scoped();
    const merged = mergeExtracted(base, { spice: "any", spiceByCategory: { main: "none", drink: "mild" } });
    expect(merged.spice).toBe("any");
    expect(merged.spiceByCategory).toEqual({ main: "hot", drink: "mild" });
  });

  it("bundle filtering applies hot only to main; other categories stay unrestricted", () => {
    const eligible = filterMenu(menu, scoped(), [], "bundle");
    const ids = eligible.map((d) => d.id);
    expect(ids).toContain("d-rice-spicy"); // main + hot
    expect(ids).toContain("d-tea"); // drink, any
    expect(ids).toContain("d-soup"); // soup, any, even though its own spice is unknown
    expect(ids).not.toContain("d-rice-egg"); // main but spice unknown → not confirmed hot
    expect(ids).not.toContain("d-option");
    expect(matchesSpicePolicy(menu.find((d) => d.id === "d-tea")!, scoped(), "bundle")).toBe(true);
  });

  it("single filtering with a category-scoped rule only returns that category's matching dishes", () => {
    const eligible = filterMenu(menu, scoped(), [], "single");
    const ids = eligible.map((d) => d.id);
    expect(ids).toEqual(["d-rice-spicy"]);
    expect(ids).not.toContain("d-tea"); // other categories are unrestricted only inside a bundle; single asks for a spicy main
  });

  it("Agent bundle tool pool exposes usable dishes without pre-deciding the user's spice choice", () => {
    const ctx = buildAgentToolContext(menu, cards, scoped(), "bundle");
    const ids = ctx.eligibleCards.map((c) => c.dishId);
    expect(ids).toContain("d-rice-spicy");
    expect(ids).toContain("d-tea");
    expect(ids).toContain("d-rice-egg"); // AI sees it and must decide/decline/offer a compromise itself
    expect(ids).not.toContain("d-unknown"); // unverified category never in bundle pool
  });

  it("judge accepts a spicy main + arbitrary drink, rejects an unconfirmed main with SPICE_MISMATCH", () => {
    const ctx = { menu, cards, mode: "live" as const, recommendationType: "bundle" as const, constraints: scoped(), composition: { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 } };
    const ok = judgeProposal({ title: "辣主餐", summary: "", items: [{ dishId: "d-rice-spicy", quantity: 1 }, { dishId: "d-tea", quantity: 1 }], reasons: [{ dishId: "d-rice-spicy", tagIds: ["spice:hot", "category:main"] }, { dishId: "d-tea", tagIds: ["category:drink"] }] }, ctx);
    expect(ok.pass).toBe(true);
    expect(ok.totalCents).toBe(1550 + 600);
    const bad = judgeProposal({ title: "不辣主餐", summary: "", items: [{ dishId: "d-rice-egg", quantity: 1 }, { dishId: "d-tea", quantity: 1 }], reasons: [{ dishId: "d-rice-egg", tagIds: ["category:main"] }, { dishId: "d-tea", tagIds: ["category:drink"] }] }, ctx);
    expect(bad.pass).toBe(false);
    expect(bad.violations.map((v) => v.code)).toContain("SPICE_MISMATCH");
    expect(bad.violations.find((v) => v.code === "SPICE_MISMATCH")?.dishId).toBe("d-rice-egg");
  });

  it("full Agent loop can pass a scoped-spice bundle without requiring the drink to be hot", async () => {
    const calls: string[] = [];
    const model = async (_system: string, user: string) => {
      calls.push(user);
      return { action: "final", note: "主食选有辣度初标的鸡肉饭，饮品随意。", proposal: { title: "香辣鸡肉饭配柠檬水", summary: "主食是辣味初标，饮品没有辣度限制。", items: [{ dishId: "d-rice-spicy", quantity: 1 }, { dishId: "d-tea", quantity: 1 }], reasons: [{ dishId: "d-rice-spicy", tagIds: ["spice:hot"] }, { dishId: "d-tea", tagIds: ["category:drink"] }] } };
    };
    const outcome = await runMealAgent({ menu, cards, mode: "live", message: "40元以内，主食要辣的，其他不限", recommendationType: "bundle", composition: { main: 1, snack: 0, drink: 1, soup: 0, dessert: 0 }, constraints: scoped(), model });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.items.map((i) => i.card.dishId)).toEqual(["d-rice-spicy", "d-tea"]);
    const payload = JSON.parse(calls[0]);
    expect(payload.task.requestedConstraints.spice).toBe("any");
    expect(payload.task.requestedConstraints.spiceByCategory).toEqual({ main: "hot" });
    expect(outcome.result.trace.some((e) => e.type === "judge" && e.pass)).toBe(true);
  });
});
