"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { campusGraph } from "@/lib/campus-graph";
import {
  describeRoute,
  destinations,
  shortestPath,
  type CampusGraph,
  type CampusNode,
} from "@/lib/campus-map";

const graph = campusGraph as CampusGraph;
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 1;

export default function CampusMapView() {
  const places = useMemo(() => destinations(graph), []);
  const [from, setFrom] = useState(places[0]?.id ?? "");
  const [to, setTo] = useState(places[1]?.id ?? places[0]?.id ?? "");
  const [showNet, setShowNet] = useState(false);
  // 第一次来（URL 没给起点、本地也没记住）时，问一句"你从哪出发"
  const [askStart, setAskStart] = useState(false);
  const [draftStart, setDraftStart] = useState("");
  const [zoom, setZoom] = useState(1);

  // 桌面默认缩到 62%，地图 1080×1920 全宽会占满整屏；手机保持满宽
  useEffect(() => {
    setZoom(window.innerWidth >= 900 ? 0.62 : 1);
  }, []);

  // 支持 /map?from=g3&to=p118
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const f = q.get("from");
    const t = q.get("to");
    if (t) setTo(t);
    if (f) setFrom(f);
    const saved = window.localStorage.getItem("campus.start");
    const remembered = saved && graph.nodes.some((n) => n.id === saved) ? saved : "";
    // 从「导航」按钮点进来的，每次都要问一次从哪出发；从侧边栏进地图则不打扰
    if (q.get("nav") === "1" && !f) {
      setDraftStart(remembered || places[0]?.id || "");
      setAskStart(true);
      return;
    }
    if (!f && remembered) setFrom(remembered);
  }, [places]);

  // 用户自己改过起点就记住，下次不再问
  const chooseStart = (id: string) => {
    setFrom(id);
    window.localStorage.setItem("campus.start", id);
  };
  const confirmStart = () => {
    if (draftStart) chooseStart(draftStart);
    setAskStart(false);
  };

  const route = useMemo(() => {
    if (!from || !to) return null;
    return shortestPath(graph, from, to);
  }, [from, to]);

  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), []);
  const empty = graph.nodes.length === 0;
  const bump = (d: number) =>
    setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round((z + d) * 100) / 100)));

  return (
    <main style={{ maxWidth: 1160, margin: "0 auto", padding: "28px 24px 80px" }}>
      <header style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div>
          <p style={{ fontSize: 11, letterSpacing: 2, color: "#b29a87", margin: 0 }}>CAMPUS WALK</p>
          <h1 style={{ fontSize: 32, margin: "6px 0 4px", letterSpacing: -0.5 }}>从哪到哪，走几步。</h1>
          <p style={{ margin: 0, color: "#8d7a6b", fontSize: 14 }}>
            距离按地图比例尺估算，为步行最短路径；楼内楼层请到现场按指示牌前往。
          </p>
        </div>
        <Link href="/" style={{ fontSize: 13, color: "#b8533e", textDecoration: "none" }}>
          ← 回到今天吃什么
        </Link>
      </header>

      {empty ? (
        <section style={{ marginTop: 28, border: "1px dashed #e0cfc2", borderRadius: 16, padding: 36, textAlign: "center", background: "#fdfaf7" }}>
          <p style={{ fontSize: 16, margin: "0 0 8px" }}>路网还没标注</p>
          <p style={{ color: "#8d7a6b", fontSize: 13, margin: "0 0 18px" }}>
            先用标注器把校门、路口和店铺标到地图上，再把导出的 JSON 填进 lib/campus-graph.ts。
          </p>
          <a href="/tools/map-annotator.html" target="_blank" rel="noreferrer"
            style={{ display: "inline-block", padding: "10px 18px", borderRadius: 10, background: "#d43830", color: "#fff", textDecoration: "none", fontSize: 14 }}>
            打开标注器 →
          </a>
        </section>
      ) : (
        <>
          <section style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", margin: "22px 0 10px" }}>
            <PlacePicker ariaLabel="起点" places={places} value={from} onChange={chooseStart} />
            <span style={{ color: "#b29a87" }}>→</span>
            <PlacePicker ariaLabel="终点" places={places} value={to} onChange={setTo} />
            <button type="button" onClick={() => setShowNet((v) => !v)} style={{ ...btnStyle, background: showNet ? "#fff5ef" : "#fff" }}>
              {showNet ? "隐藏路网" : "显示路网"}
            </button>

            <span style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: "auto" }}>
              <button type="button" onClick={() => bump(-0.1)} disabled={zoom <= MIN_ZOOM} style={{ ...btnStyle, padding: "6px 11px" }} aria-label="缩小地图">−</button>
              <span style={{ fontSize: 12, color: "#8d7a6b", minWidth: 42, textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
              <button type="button" onClick={() => bump(0.1)} disabled={zoom >= MAX_ZOOM} style={{ ...btnStyle, padding: "6px 11px" }} aria-label="放大地图">＋</button>
              <button type="button" onClick={() => setZoom(window.innerWidth >= 900 ? 0.62 : 1)} style={{ ...btnStyle, padding: "6px 10px", fontSize: 12 }}>
                重置
              </button>
            </span>
          </section>

          {route ? (
            <p style={{ margin: "0 0 12px", fontSize: 15 }}>
              <strong style={{ color: "#d43830" }}>{describeRoute(route)}</strong>
              <span style={{ color: "#8d7a6b", marginLeft: 10 }}>
                {route.path.map((id) => byId.get(id)?.label).filter(Boolean).join(" → ") || route.path.length + " 段"}
              </span>
            </p>
          ) : (
            <p style={{ margin: "0 0 12px", color: "#b8533e" }}>这两个点之间还不通路（标注时漏了连接）。</p>
          )}

          <div style={{ width: (zoom * 100) + "%", margin: "0 auto", transition: "width .18s ease" }}>
            <div style={{ position: "relative", border: "1px solid #e6d9cd", borderRadius: 16, overflow: "hidden", background: "#f3ede7" }}>
              <img src={graph.image.src} alt="校园示意地图" style={{ display: "block", width: "100%", height: "auto" }} />
              <svg viewBox={"0 0 " + graph.image.width + " " + graph.image.height}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden>
                {showNet && graph.edges.map((e, i) => {
                  const a = byId.get(e.a), b = byId.get(e.b);
                  if (!a || !b) return null;
                  return <line key={"e" + i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#3c7dd9" strokeWidth={2.5} strokeOpacity={0.4} />;
                })}
                {route && route.points.length > 1 && (
                  <>
                    <polyline
                      points={route.points.map((p) => p.x + "," + p.y).join(" ")}
                      fill="none" stroke="#d43830" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.92}
                    />
                    {route.points.map((p, i) => (
                      <circle key={"p" + i} cx={p.x} cy={p.y}
                        r={i === 0 || i === route.points.length - 1 ? 13 : 7}
                        fill={i === 0 ? "#2f9e44" : i === route.points.length - 1 ? "#d43830" : "#fff"}
                        stroke="#d43830" strokeWidth={4} />
                    ))}
                  </>
                )}
                {places.map((n) => {
                  const isEnd = n.id === from || n.id === to;
                  return (
                    <g key={n.id}>
                      {!isEnd && <circle cx={n.x} cy={n.y} r={7} fill="#8d7a6b" fillOpacity={0.5} />}
                      {isEnd && (
                        <text x={n.x + 14} y={n.y + 7} fontSize={22} fill="#4a3f37"
                          style={{ paintOrder: "stroke", stroke: "#fff", strokeWidth: 6, strokeLinejoin: "round" }}>
                          {n.label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>
        </>
      )}
        {askStart && (
          <div className="start-picker-overlay" role="dialog" aria-modal="true" aria-labelledby="start-picker-title">
            <section className="start-picker">
              <h2 id="start-picker-title">你现在从哪儿出发？</h2>
              <p>选一个离你最近的地标，路线和步行时间才准；也可以先随便看看。</p>
              <div className="start-picker-field">
                <PlacePicker ariaLabel="出发点" places={places} value={draftStart} onChange={setDraftStart} />
              </div>
              <div className="start-picker-actions">
                <button type="button" className="text-button" onClick={() => setAskStart(false)}>先随便看看</button>
                <button type="button" className="primary-button" onClick={confirmStart} disabled={!draftStart}>用这个位置出发</button>
              </div>
              <small>选过之后会记住，下次直接从这儿出发；随时可以在顶部「起点」里改。</small>
            </section>
          </div>
        )}
    </main>
  );
}

/** 带搜索的点位选择器：点位多时用它替代原生 select */
function PlacePicker({ places, value, onChange, ariaLabel }: {
  places: CampusNode[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const selected = places.find((p) => p.id === value);
  const list = useMemo(() => {
    const key = q.trim();
    return key ? places.filter((p) => (p.label ?? "").includes(key)) : places;
  }, [places, q]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={root} style={{ position: "relative" }}>
      <button type="button" aria-label={ariaLabel} aria-expanded={open}
        onClick={() => { setOpen((v) => !v); setQ(""); }}
        style={{ ...btnStyle, minWidth: 168, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <span>{selected?.label ?? "选择地点"}</span>
        <span style={{ color: "#b29a87", fontSize: 11 }}>▾</span>
      </button>
      {open && (
        <div role="listbox" aria-label={ariaLabel}
          style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 20, width: 236, background: "#fff", border: "1px solid #e6d9cd", borderRadius: 12, boxShadow: "0 14px 36px #51301b1a", padding: 8 }}>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索点位…"
            aria-label={ariaLabel + "搜索"}
            style={{ width: "100%", font: "inherit", fontSize: 13, padding: "7px 9px", border: "1px solid #e6d9cd", borderRadius: 8, marginBottom: 6, outline: "none" }} />
          <div style={{ maxHeight: 240, overflowY: "auto" }}>
            {list.length === 0 && <p style={{ fontSize: 12, color: "#b29a87", padding: "6px 4px", margin: 0 }}>没有匹配的点位</p>}
            {list.map((p) => (
              <button key={p.id} type="button" role="option" aria-selected={p.id === value}
                onClick={() => { onChange(p.id); setOpen(false); setQ(""); }}
                style={{ display: "block", width: "100%", textAlign: "left", font: "inherit", fontSize: 13, padding: "7px 9px", border: 0, borderRadius: 7, cursor: "pointer", background: p.id === value ? "#fff5ef" : "transparent", color: p.id === value ? "#b8533e" : "#3b332c" }}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const btnStyle: React.CSSProperties = {
  font: "inherit",
  fontSize: 13,
  padding: "9px 14px",
  borderRadius: 10,
  border: "1px solid #e0cfc2",
  background: "#fff",
  cursor: "pointer",
};
