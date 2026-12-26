"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { BowlLoader } from "./meal-motion";
import Link from "next/link";
import { Check, ImagePlus, MapPin, RotateCcw, Search, Sparkles, Store, Upload, X } from "lucide-react";
import { useViewer } from "./user-provider";
import type { VisionDishHit, VisionObservedView, VisionSearchResponse } from "@/lib/vision-search/schema";

const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 8 * 1024 * 1024;
const CATEGORY_TEXT: Record<string, string> = { main: "主食正餐", snack: "配菜小吃", drink: "饮品", soup: "汤", dessert: "甜品", unknown: "未确定大类" };

function sizeText(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function similarityText(hit: VisionDishHit) {
  return hit.similarity === "same_or_very_close" ? "高度相近" : "相近候选";
}

function ObservedTags({ observed }: { observed: VisionObservedView }) {
  const groups: { label: string; values: string[] }[] = [
    { label: "大类", values: observed.category !== "unknown" ? [CATEGORY_TEXT[observed.category] ?? observed.category] : [] },
    { label: "细类", values: observed.subcategories },
    { label: "可见食材", values: observed.ingredients },
    { label: "做法", values: observed.cooking },
    { label: "颜色", values: observed.colors },
  ];
  return (
    <div className="vision-observed">
      <div className="vision-observed-head">
        <b><Sparkles size={13} /> 视觉模型初判标签</b>
        <small>仅作检索线索，不是已核实的菜品/配料事实 · 整体把握 {Math.round(observed.confidence.overall * 100)}%</small>
      </div>
      <div className="vision-tag-groups">
        {groups.filter((group) => group.values.length > 0).map((group) => (
          <div key={group.label} className="vision-tag-group">
            <span>{group.label}</span>
            {group.values.map((value) => <em key={`${group.label}-${value}`}>{value}</em>)}
          </div>
        ))}
      </div>
      {observed.uncertain.length > 0 && <p className="vision-uncertain">不确定：{observed.uncertain.join("；")}</p>}
    </div>
  );
}

export default function DishImageSearch({ mode, disabled = false, onBusyChange, children }: {
  mode: "live" | "demo";
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  children: (photoButton: ReactNode) => ReactNode;
}) {
  const { user, ready: viewerReady, aiSettings, aiReady, openLogin, openApi, setAiBusy } = useViewer();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<VisionSearchResponse | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const configured = !!user && aiSettings?.configured === true;

  useEffect(() => () => { abortRef.current?.abort(); }, []);
  useEffect(() => { setAiBusy(busy); return () => setAiBusy(false); }, [busy, setAiBusy]);
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    if (!file) { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    abortRef.current?.abort();
    setBusy(false); setFile(null); setResult(null); setError("");
  }, [mode, user?.id]);

  function clearAll() {
    abortRef.current?.abort();
    setBusy(false); setFile(null); setResult(null); setError("");
    if (inputRef.current) inputRef.current.value = "";
  }

  function acceptFile(next: File | null | undefined) {
    if (!next || busy) return;
    if (!ACCEPTED.has(next.type)) { setError("暂不支持这种格式，请上传 JPG、PNG 或 WebP 图片。"); return; }
    if (next.size > MAX_BYTES) { setError("图片超过 8MB，请换一张更小的图或先压缩。"); return; }
    setError(""); setResult(null); setFile(next);
  }

  async function search() {
    if (busy || disabled) return;
    if (mode !== "live") { setError("识图找菜仅在校园真实菜单开放；历史示例没有独立的真实菜品参考照。"); return; }
    if (!file) { setError("先选择一张菜品图片。"); return; }
    if (!viewerReady || !aiReady) { setError("正在读取账号和 API 配置，请稍等一秒再试。"); return; }
    if (!user) { openLogin(); return; }
    if (!configured) { openApi(); return; }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true); setError(""); setResult(null);
    try {
      const form = new FormData();
      form.append("mode", mode);
      form.append("image", file, file.name || "dish-image");
      const response = await fetch("/api/vision/find-dish", { method: "POST", body: form, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (response.status === 401) openLogin();
      if (response.status === 428) openApi();
      const body = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok) {
        const base = typeof body.error === "string" ? body.error : "识图找菜没有完成，请重试。";
        throw new Error(response.status === 502 ? `${base} 如果持续失败，请确认“我的 API”里配置的是支持图片输入的视觉模型。` : base);
      }
      setResult(body as VisionSearchResponse);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "识图找菜没有完成，请重试。");
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }

  const blocked = disabled || busy;
  const resultTitle = result?.status === "found" ? `找到 ${result.matches.length} 道相近候选` : "本次没有找到足够相近的菜品";
  const title = busy ? "识别中" : result ? "查看识图结果" : file ? "查看已选图片" : "拍照找菜";
  const photoButton = (
    <button ref={toggleRef} type="button" className="photo-toggle" aria-label="拍照找菜"
      title={title} aria-expanded={expanded} aria-controls="photo-contents"
      data-selected={!!file} disabled={busy} onClick={() => setExpanded(!expanded)}>
      <ImagePlus size={19} aria-hidden="true" />
    </button>
  );
  return (
    <div className="photo-composer"
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded && !busy && !event.defaultPrevented && !event.isPropagationStopped()) {
          setExpanded(false);
          toggleRef.current?.focus({ preventScroll: true });
        }
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        if (blocked || mode !== "live") return;
        setExpanded(true);
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (blocked || mode !== "live") return;
        setExpanded(true);
        acceptFile(event.dataTransfer.files[0]);
      }}
    >
      {children(photoButton)}
      <section id="photo-contents" className="photo-contents vision-search" aria-label="拍照找菜" inert={!expanded}>
        <div className="photo-body">
          <div className="photo-panel">
            <div className="vision-head-actions">
              <strong>拍照找菜</strong>
              {(file || result) && <button type="button" className="text-button vision-clear" onClick={clearAll} disabled={busy}><RotateCcw size={13} />清除</button>}
              {file && <button type="button" className="vision-pick" onClick={() => inputRef.current?.click()} disabled={blocked}>更换图片</button>}
              <button type="button" className="icon-button photo-close" aria-label="收起拍照找菜" disabled={busy}
                onClick={() => { setExpanded(false); toggleRef.current?.focus({ preventScroll: true }); }}>
                <X size={16} />
              </button>
              <input ref={inputRef} className="vision-file" type="file" accept="image/jpeg,image/png,image/webp" aria-label="选择菜品图片" onChange={(event) => { acceptFile(event.target.files?.[0]); event.target.value = ""; }} />
            </div>

            {mode === "demo" ? (
              <p className="vision-demo-note">示例菜单没有实拍参考图。请切换到校园菜单后上传。</p>
            ) : !file ? (
              <div
                className={`vision-drop${dragging ? " dragging" : ""}`}
              >
                <button type="button" onClick={() => inputRef.current?.click()} disabled={blocked}>
                  <Upload size={18} />
                  <span><b>点击上传或把菜品图片拖到这里</b><small>请选一张主体清晰的照片（JPG、PNG 或 WebP，最大 8 MB）</small></span>
                </button>
              </div>
            ) : (
              <div className="vision-work">
                <div className="vision-preview-card">
                  {preview && <img src={preview} alt="待识别菜品图片预览" />}
                  <div>
                    <b title={file.name}>{file.name}</b>
                    <small>{sizeText(file.size)} · 仅用于本次识别，不保存原图</small>
                  </div>
                </div>
                <div className="vision-run-side">
                  <button type="button" className="primary-button vision-run" onClick={() => void search()} disabled={blocked || mode !== "live"}>
                    <Search size={15} />
                    {busy ? "正在看图找相近菜品…" : !user ? "登录后开始识图" : !configured ? "配置视觉 API 后开始" : "开始识图找菜"}
                  </button>
                  {busy && <button type="button" className="text-button vision-stop" onClick={() => { abortRef.current?.abort(); setBusy(false); setError("已停止本次识图。"); }}>停止</button>}
                  <small><Sparkles size={11} /> 图片会发送给你配置的个人模型 API；请避免包含人脸、付款码等无关信息。</small>
                </div>
              </div>
            )}

            {busy && (
              <div className="vision-progress" role="status">
                <BowlLoader />
                <div><b>正在比对菜单照片…</b></div>
              </div>
            )}
            {error && <p className="vision-error" role="alert"><X size={15} /> {error}</p>}

            {result && (
              <div className={`vision-result ${result.status}`} aria-live="polite">
                {result.observed && <ObservedTags observed={result.observed} />}
                <div className="vision-result-head">
                  <div>
                    <b>{result.status === "found" ? <Check size={15} /> : <Search size={15} />}{resultTitle}</b>
                    <p>{result.reason}</p>
                  </div>
                  <small>粗召回 {result.candidateCount} 道 → 视觉对照 {result.rerankedCount} 张参考照 · {(result.stats.totalMs / 1000).toFixed(1)}s</small>
                </div>
                {result.status === "found" && (
                  <>
                    <div className="vision-cards">
                      {result.matches.map((hit) => (
                        <article key={hit.dishId} className="vision-card">
                          <Link href={`/dishes/${encodeURIComponent(hit.dishId)}?mode=live`} className="vision-card-photo" aria-label={`查看${hit.name}详情`}>
                            <img src={hit.imageUrl} alt={`${hit.name}参考照片`} loading="lazy" />
                          </Link>
                          <div className="vision-card-body">
                            <div className="vision-card-top">
                              <span className={`vision-sim ${hit.similarity}`}>{similarityText(hit)} · {Math.round(hit.confidence * 100)}%</span>
                              <span className="vision-price">{hit.priceLabel}</span>
                            </div>
                            <h4><Link href={`/dishes/${encodeURIComponent(hit.dishId)}?mode=live`}>{hit.name}</Link></h4>
                            <p className="vision-shop"><Store size={13} /><b>{hit.canteen}</b><span><MapPin size={12} />{hit.location || "位置未标注"}</span></p>
                            <p className="vision-kind">{hit.categoryLabel}{hit.subcategory ? ` / ${hit.subcategory}` : ""}</p>
                            {hit.samePoints.length > 0 && <p className="vision-same"><b>相似点</b>{hit.samePoints.join("；")}</p>}
                            {hit.differences.length > 0 && <p className="vision-diff"><b>可能差异</b>{hit.differences.join("；")}</p>}
                          </div>
                        </article>
                      ))}
                    </div>
                    <p className="vision-result-note">这些是视觉外观上的相近候选，不是已确认的同款菜品；菜名、店铺来自真实菜单，口味/配料请以窗口实物与公示为准。</p>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
