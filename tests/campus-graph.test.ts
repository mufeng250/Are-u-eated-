import { describe, expect, it } from "vitest";
import { campusGraph, anchorForLocation } from "@/lib/campus-graph";
import { shortestPath } from "@/lib/campus-map";

const labelOf = (id: string | null) =>
  campusGraph.nodes.find((n) => n.id === id)?.label ?? null;

describe("人工标注的校园路网", () => {
  it("数据规模与连通性符合预期", () => {
    expect(campusGraph.nodes.length).toBeGreaterThan(50);
    expect(campusGraph.edges.length).toBeGreaterThan(50);
    const ids = new Set(campusGraph.nodes.map((n) => n.id));
    expect(ids.size).toBe(campusGraph.nodes.length);
    for (const e of campusGraph.edges) {
      expect(ids.has(e.a) && ids.has(e.b)).toBe(true);
      expect(e.a).not.toBe(e.b);
    }
  });

  it("四个校门都能走到南区食堂（全图连通）", () => {
    const canteen = campusGraph.nodes.find((n) => n.label === "南区食堂");
    expect(canteen).toBeTruthy();
    for (const gate of ["西一门", "西二门", "东一门", "东二门"]) {
      const g = campusGraph.nodes.find((n) => n.label === gate);
      expect(g, gate).toBeTruthy();
      const route = shortestPath(campusGraph, g!.id, canteen!.id);
      expect(route, gate).toBeTruthy();
      expect(route!.meters).toBeGreaterThan(100);
    }
  });

  it("店铺按 location 解析到对应地标", () => {
    expect(labelOf(anchorForLocation("食堂3楼 · 一品香"))).toBe("南区食堂");
    expect(labelOf(anchorForLocation("食堂1楼 · 包子叔叔"))).toBe("南区食堂");
    expect(labelOf(anchorForLocation("商业街 · 蜜雪冰城"))).toBe("南区商业街");
    expect(labelOf(anchorForLocation("食堂1楼 · 卡士多汉堡"))).toBe("北区食堂");
    expect(labelOf(anchorForLocation("商业街 · 古茗奶茶"))).toBe("北区商圈");
    expect(labelOf(anchorForLocation("文化中心 · 玲珑坊"))).toBe("文化中心");
  });

  it("陌生窗口与空值返回 null，不瞎猜", () => {
    expect(anchorForLocation("食堂9楼 · 不存在的店")).toBeNull();
    expect(anchorForLocation(null)).toBeNull();
    expect(anchorForLocation("")).toBeNull();
  });
});
