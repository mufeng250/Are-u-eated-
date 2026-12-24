import { describe, expect, it } from "vitest";
import {
  buildAdjacency,
  describeRoute,
  destinations,
  edgeMeters,
  shortestPath,
  type CampusGraph,
} from "@/lib/campus-map";

const base = (nodes: CampusGraph["nodes"], edges: CampusGraph["edges"]): CampusGraph => ({
  image: { src: "/map/campus.jpg", width: 1000, height: 1000 },
  metersPerPixel: 1,
  nodes,
  edges,
});

describe("校园路网与最短路", () => {
  it("沿唯一的边走到终点", () => {
    const g = base(
      [
        { id: "a", x: 0, y: 0, kind: "gate", label: "东一门" },
        { id: "b", x: 100, y: 0, kind: "junction" },
        { id: "c", x: 200, y: 0, kind: "poi", label: "一品香" },
      ],
      [
        { a: "a", b: "b" },
        { a: "b", b: "c" },
      ],
    );
    const r = shortestPath(g, "a", "c");
    expect(r?.path).toEqual(["a", "b", "c"]);
    expect(r?.meters).toBe(200);
    expect(r?.minutes).toBe(3);
    expect(r?.points.map((p) => p.x)).toEqual([0, 100, 200]);
  });

  it("有对角线捷径时选更短的一条，而不是绕路", () => {
    const g = base(
      [
        { id: "n1", x: 0, y: 0, kind: "gate" },
        { id: "n2", x: 300, y: 0, kind: "junction" },
        { id: "n3", x: 0, y: 400, kind: "junction" },
        { id: "n4", x: 300, y: 400, kind: "poi" },
      ],
      [
        { a: "n1", b: "n2" },
        { a: "n2", b: "n4" },
        { a: "n1", b: "n3" },
        { a: "n3", b: "n4" },
        { a: "n1", b: "n4" },
      ],
    );
    const r = shortestPath(g, "n1", "n4");
    expect(r?.path).toEqual(["n1", "n4"]);
    expect(r?.meters).toBe(500); // 3-4-5 勾股
  });

  it("惩罚系数能让「近但要爬台阶」的边输给绕路", () => {
    const nodes: CampusGraph["nodes"] = [
      { id: "a", x: 0, y: 0, kind: "gate" },
      { id: "c", x: 0, y: 50, kind: "junction" },
      { id: "b", x: 100, y: 50, kind: "poi" },
    ];
    const flat = base(nodes, [
      { a: "a", b: "c" },
      { a: "c", b: "b" },
      { a: "a", b: "b" },
    ]);
    expect(shortestPath(flat, "a", "b")?.path).toEqual(["a", "b"]);

    const stairs = base(nodes, [
      { a: "a", b: "c" },
      { a: "c", b: "b" },
      { a: "a", b: "b", penalty: 3 },
    ]);
    expect(shortestPath(stairs, "a", "b")?.path).toEqual(["a", "c", "b"]);
  });

  it("不可达返回 null，同一节点返回 0 米", () => {
    const g = base(
      [
        { id: "a", x: 0, y: 0, kind: "gate" },
        { id: "b", x: 100, y: 0, kind: "poi" },
        { id: "z", x: 500, y: 500, kind: "poi" },
      ],
      [{ a: "a", b: "b" }],
    );
    expect(shortestPath(g, "a", "z")).toBeNull();
    expect(shortestPath(g, "a", "不存在")).toBeNull();
    const same = shortestPath(g, "a", "a");
    expect(same?.meters).toBe(0);
    expect(same?.path).toEqual(["a"]);
  });

  it("悬空边（引用了不存在的节点）被忽略，不抛错", () => {
    const g = base(
      [
        { id: "a", x: 0, y: 0, kind: "gate" },
        { id: "b", x: 100, y: 0, kind: "poi" },
      ],
      [
        { a: "a", b: "b" },
        { a: "a", b: "幽灵" },
      ],
    );
    expect(() => buildAdjacency(g)).not.toThrow();
    expect(shortestPath(g, "a", "b")?.meters).toBe(100);
  });

  it("比例尺参与换算：米/像素 = 0.5 时距离减半", () => {
    const g: CampusGraph = {
      image: { src: "x", width: 10, height: 10 },
      metersPerPixel: 0.5,
      nodes: [
        { id: "a", x: 0, y: 0, kind: "gate" },
        { id: "b", x: 400, y: 0, kind: "poi" },
      ],
      edges: [{ a: "a", b: "b" }],
    };
    expect(shortestPath(g, "a", "b")?.meters).toBe(200);
  });

  it("边长按惩罚系数放大", () => {
    const g = base(
      [
        { id: "a", x: 0, y: 0, kind: "gate" },
        { id: "b", x: 100, y: 0, kind: "poi" },
      ],
      [],
    );
    const [a, b] = g.nodes;
    expect(edgeMeters(g, a, b)).toBe(100);
    expect(edgeMeters(g, a, b, 0.25)).toBe(125);
  });

  it("文案带「约」与分钟数，下拉只列有名字的 POI 和校门", () => {
    expect(describeRoute({ meters: 320, minutes: 5 })).toBe("约 320 米 · 步行 5 分钟");
    expect(describeRoute({ meters: 6, minutes: 1 })).toBe("约 <10 米 · 步行 1 分钟");
    const g = base(
      [
        { id: "a", x: 0, y: 0, kind: "gate", label: "东一门" },
        { id: "b", x: 1, y: 0, kind: "junction" },
        { id: "c", x: 2, y: 0, kind: "poi", label: "一品香" },
      ],
      [],
    );
    expect(destinations(g).map((n) => n.label)).toEqual(["东一门", "一品香"]);
  });
});
