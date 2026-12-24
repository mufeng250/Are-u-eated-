/**
 * 校园路网：把一张手绘地图变成可寻路的图。
 *
 * 坐标系 = 底图像素坐标（(0,0) 在左上角），距离 = 像素距离 × metersPerPixel。
 * 比例尺用标准 400 米跑道标定，手绘图非严格等比，输出一律标注「约」。
 */

export type NodeKind = "poi" | "junction" | "gate";

export type CampusNode = {
  id: string;
  /** 底图像素坐标 */
  x: number;
  y: number;
  kind: NodeKind;
  /** 展示名，如「一品香」「东一门」 */
  label?: string;
};

export type CampusEdge = {
  a: string;
  b: string;
  /** 额外惩罚系数：台阶 +0.25、绕行 +0.1，默认 0 */
  penalty?: number;
};

export type CampusGraph = {
  image: { src: string; width: number; height: number };
  /** 米 / 像素 */
  metersPerPixel: number;
  nodes: CampusNode[];
  edges: CampusEdge[];
};

export type RouteResult = {
  /** 从起点到终点的节点 id 序列 */
  path: string[];
  /** 折线坐标，直接给 SVG polyline 用 */
  points: { x: number; y: number }[];
  meters: number;
  minutes: number;
};

/** 步行速度：75 米/分钟（约 1.25 m/s，普通步速） */
export const WALK_METERS_PER_MINUTE = 75;

export function nodeIndex(graph: CampusGraph) {
  const map = new Map<string, CampusNode>();
  for (const n of graph.nodes) map.set(n.id, n);
  return map;
}

export function edgeMeters(
  graph: CampusGraph,
  a: CampusNode,
  b: CampusNode,
  penalty = 0,
) {
  const px = Math.hypot(a.x - b.x, a.y - b.y);
  return px * graph.metersPerPixel * (1 + penalty);
}

/**
 * 邻接表。无向图，边的两个方向权重相同。
 * 悬空边（引用了不存在的节点）会被忽略，不抛错——标注到一半也能跑。
 */
export function buildAdjacency(graph: CampusGraph) {
  const byId = nodeIndex(graph);
  const adj = new Map<string, { to: string; meters: number }[]>();
  for (const n of graph.nodes) adj.set(n.id, []);
  for (const e of graph.edges) {
    const a = byId.get(e.a);
    const b = byId.get(e.b);
    if (!a || !b || a.id === b.id) continue;
    const meters = edgeMeters(graph, a, b, e.penalty ?? 0);
    adj.get(a.id)!.push({ to: b.id, meters });
    adj.get(b.id)!.push({ to: a.id, meters });
  }
  return adj;
}

/**
 * Dijkstra 单源最短路。
 * 节点规模在本项目里是几十个，用线性扫描取最小值的朴素实现即可（毫秒级），
 * 不引入优先队列依赖。
 */
export function shortestPath(
  graph: CampusGraph,
  from: string,
  to: string,
): RouteResult | null {
  const byId = nodeIndex(graph);
  if (!byId.has(from) || !byId.has(to)) return null;
  if (from === to)
    return { path: [from], points: [byId.get(from)!], meters: 0, minutes: 0 };

  const adj = buildAdjacency(graph);
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (const n of graph.nodes) dist.set(n.id, Infinity);
  dist.set(from, 0);

  while (true) {
    let current: string | null = null;
    let best = Infinity;
    for (const [id, d] of dist) {
      if (done.has(id) || d >= best) continue;
      // 距离相同时按 id 排序，保证结果稳定、可测试
      if (d === best && current !== null && id > current) continue;
      best = d;
      current = id;
    }
    if (current === null) break;
    if (current === to) break;
    done.add(current);
    for (const edge of adj.get(current) ?? []) {
      if (done.has(edge.to)) continue;
      const next = best + edge.meters;
      if (next < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, next);
        prev.set(edge.to, current);
      }
    }
  }

  const total = dist.get(to) ?? Infinity;
  if (!Number.isFinite(total)) return null;

  const path: string[] = [to];
  let cursor = to;
  while (cursor !== from) {
    const p = prev.get(cursor);
    if (!p) return null;
    path.unshift(p);
    cursor = p;
  }
  return {
    path,
    points: path.map((id) => byId.get(id)!),
    meters: Math.round(total),
    minutes: Math.max(1, Math.round(total / WALK_METERS_PER_MINUTE)),
  };
}

/** 「约 320 米 · 步行 4 分钟」；不足一分钟按 1 分钟算 */
export function describeRoute(route: Pick<RouteResult, "meters" | "minutes">) {
  const m = route.meters < 10 ? "<10" : String(route.meters);
  return "约 " + m + " 米 · 步行 " + route.minutes + " 分钟";
}

/** 供 UI 下拉框用：只列有名字的 POI 与校门 */
export function destinations(graph: CampusGraph) {
  return graph.nodes
    .filter((n) => n.label && (n.kind === "poi" || n.kind === "gate"))
    .sort((a, b) => (a.label ?? "").localeCompare(b.label ?? "", "zh-CN"));
}
