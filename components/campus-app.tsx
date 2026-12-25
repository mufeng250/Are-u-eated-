"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronDown,
  Clock3,
  History,
  Leaf,
  MapPin,
  RotateCcw,
  ShieldCheck,
  Soup,
  Sparkles,
  Trash2,
  ShoppingBag,
  Wallet,
  X,
  Utensils,
  RefreshCw,
  LoaderCircle,
  Plus,
} from "lucide-react";
import MealComposer from "./meal-composer";
import { useVoiceInput, VoiceButton, VoiceStatus } from "./voice-input";
import RecommendProgress from "./recommend-progress";
import BundleResults from "./bundle-results";
import { defaultComposition,compositionSchema,type Composition,type RecommendProgress as ProgressData } from "@/lib/meal-types";
import { readRecommendation,RecommendationStreamError } from "@/lib/recommend-stream";
import { useViewer } from "./user-provider";
import PersonalizedPicks from "./personalized-picks";
import { detectMealIntent } from "@/lib/intent";
import FilterDropdown from "./filter-dropdown";
import AppSidebar, { useSidebar, SidebarToggle } from "./app-sidebar";
import { useCart } from "./cart-provider";
import {
  defaultConstraints,
  constraintsSchema,
  type Constraints,
  type MenuItem,
  type RecommendResponse,
  type Recommendation,
} from "@/lib/types";
import { emptyFeedback, type FeedbackSummary } from "@/lib/feedback-types";

type Tab = "today" | "favorites" | "history";
type HistoryEntry = {
  owner?: string;
  id: string;
  at: string;
  message: string;
  response: RecommendResponse;
};
type Saved = Recommendation & { savedMode: "demo" | "live" };
const FAV_KEY = "campus-bites:favorites:v1",
  HISTORY_KEY = "campus-bites:history:v1";
const money = (value: number) =>
  new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value);
function readStored<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}
async function fetchJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "请求失败，请重试。");
  return body;
}

export default function CampusApp() {
  const {user:viewer,ready:viewerReady,aiSettings,aiReady,openLogin,openApi,setAiBusy}=useViewer();
  const owner=viewer?.id||"guest";
  const personalAiConfigured=!!viewer&&aiSettings?.configured===true;
  const previousOwner=useRef<string|undefined>(undefined);
  const [resultOwner,setResultOwner]=useState<string|undefined>(undefined);
  const [tab, setTab] = useState<Tab>("today");
  const [mode, setMode] = useState<"live" | "demo">("live");
  const { setMode: setCartMode } = useCart();
  useEffect(()=>setCartMode(mode),[mode,setCartMode]);
  const [recommendationType,setRecommendationType]=useState<"single"|"bundle">("single");
  // 自提：只搭配同一区域（同一食堂同一层/同一商圈）；外卖：允许跨区
  const [fulfillment,setFulfillment]=useState<"pickup"|"delivery">("pickup");
  const [composition,setComposition]=useState<Composition>({...defaultComposition});
  const [seenBundleIds,setSeenBundleIds]=useState<string[]>([]);
  const [progress,setProgress]=useState<ProgressData|null>(null);
  const [requestFailed,setRequestFailed]=useState(false),[cancelled,setCancelled]=useState(false);
  const controllerRef=useRef<AbortController|null>(null),requestSerial=useRef(0);
  useEffect(()=>()=>{requestSerial.current++;controllerRef.current?.abort();},[]);
  const [message, setMessage] = useState("");
  const [constraints, setConstraints] = useState<Constraints>({
    ...defaultConstraints,
  });
  const [result, setResult] = useState<RecommendResponse | null>(null);
  const [seenIds, setSeenIds] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<{
    items: MenuItem[];
    canteens: string[];
    aiConfigured: boolean;
    dbConfigured: boolean;
  } | null>(null);
  const [favorites, setFavorites] = useState<Saved[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const visibleHistory=history.filter(entry=>!entry.owner||entry.owner===owner);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const voice = useVoiceInput(message, setMessage, `${mode}:${tab}:${owner}`, busy);
  useEffect(()=>{setAiBusy(busy);return()=>setAiBusy(false);},[busy,setAiBusy]);
  const [error, setError] = useState("");
  const [lastRequest, setLastRequest] = useState<{
    text: string;
    refresh: boolean;
    composition: Composition;
    recommendationType: "single"|"bundle";
  } | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sidebar = useSidebar();
  const [avoidText, setAvoidText] = useState("");
  const [allergyText, setAllergyText] = useState("");
  const [toast, setToast] = useState("");
  const [failedImages, setFailedImages] = useState<Set<string>>(
    () => new Set(),
  );
  const resultRef = useRef<HTMLDivElement>(null);
  const requestLock = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState<Record<string, FeedbackSummary>>({});
  const restoreScroll = useRef<number | null>(null);
  useEffect(()=>{
    if(!viewerReady)return;
    if((previousOwner.current!==undefined&&previousOwner.current!==owner)||(result?.personalization?.active&&resultOwner!==undefined&&resultOwner!==owner)){
      requestSerial.current++;controllerRef.current?.abort();requestLock.current=false;setBusy(false);setResult(null);setProgress(null);setSeenIds([]);setSeenBundleIds([]);
    }
    previousOwner.current=owner;
  },[owner,viewerReady,resultOwner,result?.personalization?.active]);
  const visibleDishes =
    tab === "favorites"
      ? favorites.map((x) => ({ id: x.id, mode: x.savedMode }))
      : result?.items.map((x) => ({ id: x.id, mode: result.mode })) || [];
  const visibleKey = JSON.stringify(visibleDishes);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const load = async () => {
      const parsed = JSON.parse(visibleKey) as {
        id: string;
        mode: "demo" | "live";
      }[];
      for (const group of ["demo", "live"] as const) {
        const ids = parsed
          .filter((x) => x.mode === group)
          .map((x) => x.id)
          .slice(0, 100);
        if (!ids.length) continue;
        try {
          const data = await fetchJson("/api/feedback/summary", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: group, ids }),
          });
          if (active)
            setFeedback((previous) => ({
              ...previous,
              ...Object.fromEntries(
                Object.entries(
                  data.summaries as Record<string, FeedbackSummary>,
                ).map(([id, value]) => [`${group}:${id}`, value]),
              ),
            }));
        } catch {
          if (active)
            setFeedback((previous) => ({
              ...previous,
              ...Object.fromEntries(
                ids.map((id) => [`${group}:${id}`, emptyFeedback(false)]),
              ),
            }));
        }
      }
    };
    void load();
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [visibleKey, ready]);
  function rememberMeal() {
    try {
      if (window.location.pathname === "/classic") sessionStorage.setItem("campus-bites:detail-return", "1");
      sessionStorage.setItem(
        "campus-bites:meal-view:v1",
        JSON.stringify({
          version: 1,
          recommendationType, composition, seenBundleIds, fulfillment, owner:resultOwner,
          mode,
          tab,
          message,
          constraints,
          result,
          seenIds,
          avoidText,
          allergyText,
          scroll: window.scrollY,
        }),
      );
    } catch {
      /* Browsers may disable session storage. */
    }
  }
  useEffect(() => {
    setFavorites(readStored<Saved>(FAV_KEY));
    setHistory(readStored<HistoryEntry>(HISTORY_KEY));
    try {
      const requested = new URLSearchParams(window.location.search);
      const requestedTab = requested.get("tab");
      if (requested.has("new")) {
        sessionStorage.removeItem("campus-bites:detail-return");
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
      }
      if (
        !requested.has("new") &&
        (new URLSearchParams(window.location.search).has("restore") ||
          sessionStorage.getItem("campus-bites:detail-return") === "1")
      ) {
        sessionStorage.removeItem("campus-bites:detail-return");
        if (new URLSearchParams(window.location.search).has("restore"))
          window.history.replaceState(
            window.history.state,
            "",
            window.location.pathname,
          );
        const view = JSON.parse(
          sessionStorage.getItem("campus-bites:meal-view:v1") || "null",
        );
        if (
          view?.version === 1 &&
          ["demo", "live"].includes(view.mode) &&
          ["today", "favorites", "history"].includes(view.tab)
        ) {
          const restored = constraintsSchema.safeParse(view.constraints);
          if (restored.success) {
            setResultOwner(view.owner);setMode(view.mode);
            setFulfillment(view.fulfillment==="delivery"?"delivery":"pickup");
            setRecommendationType(view.recommendationType==="bundle"?"bundle":"single");
            const restoredComposition=compositionSchema.safeParse(view.composition);
            if(restoredComposition.success)setComposition(restoredComposition.data);
            setSeenBundleIds(Array.isArray(view.seenBundleIds)?view.seenBundleIds.filter((id:unknown)=>typeof id==="string").slice(-200):[]);
            setTab(view.tab);
            setConstraints(restored.data);
            setSeenIds(
              Array.isArray(view.seenIds)
                ? view.seenIds
                    .filter((x: unknown) => typeof x === "string")
                    .slice(0, 300)
                : [],
            );
            setMessage(typeof view.message === "string" ? view.message : "");
            setAvoidText(
              typeof view.avoidText === "string" ? view.avoidText : "",
            );
            setAllergyText(
              typeof view.allergyText === "string" ? view.allergyText : "",
            );
            if (
              view.result &&
              Array.isArray(view.result.items) &&
              view.result.items.length <= 3 &&
              Array.isArray(view.result.suggestions) &&
              constraintsSchema.safeParse(view.result.constraints).success
            )
              setResult(view.result);
            restoreScroll.current = Number.isFinite(view.scroll)
              ? view.scroll
              : 0;
          }
        }
      }
      if (["today", "favorites", "history"].includes(requestedTab || ""))
        setTab(requestedTab as Tab);
      if (requested.has("tab"))
        window.history.replaceState(
          window.history.state,
          "",
          window.location.pathname,
        );
    } catch {
      /* Ignore invalid or unavailable browser state. */
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (ready && restoreScroll.current !== null) {
      const y = restoreScroll.current;
      restoreScroll.current = null;
      const timer = setTimeout(
        () => window.scrollTo({ top: y, behavior: "instant" }),
        200,
      );
      return () => clearTimeout(timer);
    }
  }, [ready]);
  useEffect(() => {
    if (ready) {
      try {
        localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
        localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
      } catch {
        setToast("浏览器存储已满，最新记录可能无法保留。");
      }
    }
  }, [favorites, history, ready]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    let active = true;
    setCatalog(null);
    fetchJson(`/api/menu?mode=${mode}`)
      .then((data) => {
        if (active) setCatalog(data);
      })
      .catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
    };
  }, [mode]);
  const changeMode = () => {
    if (busy) return;
    voice.cancel();
    setMode(mode === "live" ? "demo" : "live");
    setResult(null);setProgress(null);setRequestFailed(false);setCancelled(false);
    setSeenBundleIds([]);setSeenIds([]); setSeenBundleIds([]);
    setError("");
    setConstraints({ ...defaultConstraints });
    setAvoidText("");
    setAllergyText("");
    setMessage("");
    setTab("today");
  };
  const editConstraints = (patch: Partial<Constraints>) => {
    setConstraints((c) => ({ ...c, ...patch }));
    setSeenIds([]); setSeenBundleIds([]);
  };
  const navigate = (next: Tab) => {
    if (busy) return;
    setTab(next);
    sidebar.closeMobile();
  };
  const newMeal = () => {
    if (busy) return;
    voice.cancel();
    navigate("today");
    setResult(null);
    setSeenIds([]);
    setMessage("");
    setError("");
    setConstraints({ ...defaultConstraints });
    setAvoidText("");
    setAllergyText("");
    inputRef.current?.focus();
  };
  function cancelRecommendation(){
    requestSerial.current++;controllerRef.current?.abort();requestLock.current=false;setBusy(false);setCancelled(true);setRequestFailed(false);setProgress(previous=>previous||{stage:"understanding",label:"本次推荐已取消",engine:"rules"});
  }
  async function recommend(text = message, refresh = false, requestedComposition=composition, requestedType=recommendationType) {
    if (requestLock.current || voice.active) return;
    if(!viewerReady||!aiReady){setError("正在读取账号和API配置，请稍后重试。");return;}
    if(!viewer||!personalAiConfigured){setMessage(text);setLastRequest({text,refresh,composition:requestedComposition,recommendationType:requestedType});if(!viewer)openLogin();else openApi();return;}
    requestLock.current=true;const serial=++requestSerial.current;
    const controller=new AbortController();controllerRef.current=controller;
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(65000)]);
    setBusy(true);setError("");setProgress(null);setCancelled(false);setRequestFailed(false);setTab("today");
    // 文本里已经说清"一份主食一份配菜一份饮料"时，自动切到套餐模式，避免口头要套餐却按单品筛
    const intent=detectMealIntent(text);
    const sendType=intent.bundle?"bundle":requestedType;
    const sendComposition=intent.composition??requestedComposition;
    if(intent.bundle&&requestedType!=="bundle"){setRecommendationType("bundle");if(intent.composition){setComposition(intent.composition);setSeenBundleIds([]);}}
    setLastRequest({text,refresh,composition:sendComposition,recommendationType:sendType});
    try {
      const response=await fetch("/api/recommend",{
        method:"POST",headers:{"Content-Type":"application/json",Accept:"text/event-stream"},signal,
        body:JSON.stringify({mode,message:text,constraints,seenIds,refresh,recommendationType:sendType,composition:sendComposition,seenBundleIds,fulfillment}),
      });
      if(response.status===401)openLogin();
      if(response.status===428){setAiBusy(false);openApi();}
      const data=await readRecommendation(response,p=>{if(serial===requestSerial.current)setProgress(p);},signal);
      if(serial!==requestSerial.current)return;
      setResultOwner(owner);setFulfillment(data.fulfillment??fulfillment);setResult(data);setConstraints(data.constraints);setAvoidText(data.constraints.avoid.join("、"));setAllergyText(data.constraints.allergies.join("、"));
      setSeenIds(data.seenIds);setSeenBundleIds(data.seenBundleIds||[]);setMessage("");
      if(data.status==="ok")setHistory(previous=>[{id:crypto.randomUUID(),owner,at:new Date().toISOString(),message:text||"帮我决定",response:data},...previous].slice(0,30));
      setTimeout(()=>resultRef.current?.scrollIntoView({behavior:"smooth",block:"start"}),80);
    }catch(error){
      if(serial!==requestSerial.current)return;
      if(controller.signal.aborted){setCancelled(true);return;}
      setRequestFailed(true);setError(error instanceof Error?(error.name==="TimeoutError"?"本次推荐超时，请重试。":error.message):"请求失败，请重试。");
      const failedStage=error instanceof RecommendationStreamError?error.stage:undefined;
      if(failedStage)setProgress(previous=>({...previous||{label:"处理失败",engine:"rules" as const},stage:failedStage}));
    }finally{if(serial===requestSerial.current){requestLock.current=false;setBusy(false);}}
  }
  function toggleFavorite(item: Recommendation, itemMode: "demo" | "live") {
    const exists = favorites.some(
      (x) => x.id === item.id && x.savedMode === itemMode,
    );
    setFavorites((previous) =>
      exists
        ? previous.filter(
            (x) => !(x.id === item.id && x.savedMode === itemMode),
          )
        : [{ ...item, savedMode: itemMode }, ...previous].slice(0, 100),
    );
    setToast(exists ? "已取消收藏" : "已收藏，留给下一次纠结");
  }
  const activeCount =
    constraints.avoid.length +
    constraints.allergies.length +
    constraints.exclude.length;
  function renderCard(
    item: Recommendation,
    itemMode: "demo" | "live",
    index: number,
  ) {
    const summary = feedback[`${itemMode}:${item.id}`] || item.feedbackSummary;
    const href = `/dishes/${encodeURIComponent(item.id)}?mode=${itemMode}`;
    const enterDetail = () => {
      rememberMeal();
      try {
        sessionStorage.setItem("campus-bites:detail-return", "1");
      } catch {}
    };
    const saved = favorites.some(
      (x) => x.id === item.id && x.savedMode === itemMode,
    );
    return (
      <article
        className="food-card"
        key={`${itemMode}-${item.id}`}
        style={{ animationDelay: `${index * 65}ms` }}
      >
        <div className={`food-placeholder food-tone-${index % 3}`}>
          <Link
            href={href}
            className="dish-card-hit"
            aria-label={`查看${item.name}详情`}
            onClick={enterDetail}
          />
          {item.image_url && !failedImages.has(item.id) && (
            <img
              className="food-photo"
              src={item.image_url}
              alt={`${item.name}的菜品类别示意图，非窗口实拍`}
              loading="lazy"
              decoding="async"
              onError={() =>
                setFailedImages((previous) => new Set([...previous, item.id]))
              }
            />
          )}
          <span className="placeholder-label">
            {item.image_url && !failedImages.has(item.id)
              ? "示意图 · 非窗口实拍"
              : itemMode === "demo"
                ? "网络历史示例 · 无实拍图"
                : "待补充实拍图"}
          </span>
          <div className="plate">
            <Soup size={48} strokeWidth={1.1} />
          </div>
          <span className="card-number">0{index + 1}</span>
          <button
            className={`save-button ${saved ? "saved" : ""}`}
            aria-label={`${saved ? "取消收藏" : "收藏"}${item.name}`}
            onClick={() => toggleFavorite(item, itemMode)}
          >
            <Bookmark size={18} fill={saved ? "currentColor" : "none"} />
          </button>
        </div>
        <div className="food-content">
          <div className="food-title">
            <h3>
              <Link href={href} onClick={enterDetail}>
                {item.name}
              </Link>
            </h3>
            <span className="price">
              {item.price !== null ? (
                <>
                  <small>¥</small>
                  {money(item.price)}
                </>
              ) : (
                <small>价格待核实</small>
              )}
            </span>
          </div>
          <Link className="shop-entry" href={`/shop/${encodeURIComponent(item.id)}?mode=${itemMode}`} onClick={enterDetail} aria-label={`进店选择${item.name}`}><Plus size={16}/>进店选这道</Link>
          <p className="food-location">
            <MapPin size={13} />
            {item.canteen}
            {item.location ? ` · ${item.location}` : " · 窗口待补充"}
          </p>
          <div className="food-reason">
            <Sparkles size={14} />
            <p>{item.reason}</p>
          </div>
          {item.personalReason&&<p className="personal-caption">{item.personalReason}</p>}
          <div className="card-label-row">
            <div className="food-tags">
              {item.spice && (
                <span>
                  {{ none: "不辣", mild: "微辣", hot: "辣味" }[item.spice]}
                </span>
              )}
              {itemMode === "demo" && <span>演示数据</span>}
              {!item.ingredients_verified && <span>食材待核实</span>}
              {!item.spice&&item.category!=="drink"&&<span>辣度待确认</span>}
            </div>
            <div className="community-tags" aria-label="大家的口味评价">
              {summary?.available && summary.topTags.length ? (
                summary.topTags.map((tag) => (
                  <Link
                    href={href}
                    onClick={enterDetail}
                    key={tag.id}
                    title={`${tag.label}：${tag.count}人`}
                  >
                    {tag.label}
                    <b>· {tag.count}</b>
                  </Link>
                ))
              ) : (
                <Link
                  className="community-empty"
                  href={href}
                  onClick={enterDetail}
                >
                  {summary && !summary.available
                    ? "评价暂不可用"
                    : "暂无口味评价"}
                </Link>
              )}
            </div>
          </div>
          <details className="source-details">
            <summary>
              查看菜单依据 <ChevronDown size={12} />
            </summary>
            <p>{item.source_label}</p>
            {item.source_url && (
              <p>
                <a href={item.source_url} target="_blank" rel="noreferrer">
                  查看公开价目表 ↗
                </a>
              </p>
            )}
            {item.source_date && (
              <p>
                资料发布日期：{item.source_date}
                {itemMode === "demo" ? "（历史价格，仅供演示）" : ""}
              </p>
            )}
            {item.portion && <p>计价份量：{item.portion}</p>}
            {item.image_source && (
              <p>
                <a href={item.image_source} target="_blank" rel="noreferrer">
                  图片来源 · Pexels ↗
                </a>
              </p>
            )}
            <p>
              核实于{" "}
              {new Date(item.verified_at).toLocaleDateString("zh-CN", {
                timeZone: "Asia/Shanghai",
              })}
            </p>
            <p>
              {item.ingredients.length
                ? `标注食材：${item.ingredients.join("、")}`
                : "尚无完整食材记录"}
            </p>
            <p>
              价格以窗口当日公示为准。
              {item.ingredients_verified
                ? "菜单食材已经人工核对，过敏者仍需向窗口确认交叉接触。"
                : "不能据此确认过敏限制。"}
            </p>
          </details>
        </div>
      </article>
    );
  }
  return (
    <div className={sidebar.shellClass}>
      <AppSidebar
        sidebar={sidebar}
        active={tab}
        favoriteCount={favorites.length}
        busy={busy}
        onNavigate={navigate}
        onNewMeal={newMeal}
        onLeave={rememberMeal}
      />
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-left">
            <SidebarToggle sidebar={sidebar} />

            <span className="desktop-eyebrow">一餐一念，好好吃饭</span>
            <span className="mobile-brand">今天吃什么</span>
          </div>
          <div className="topbar-right">
            <span className="campus-location">
              <MapPin size={14} />
              今天吃什么
            </span>
            <button
              className={`mode-button ${mode === "demo" ? "mode-active" : ""}`}
              disabled={busy}
              onClick={changeMode}
            >
              {mode === "demo" ? (
                <>
                  <span className="mode-dot" />
                  示例演示中
                  <X size={12} />
                </>
              ) : (
                <>
                  <Sparkles size={13} />
                  体验示例
                </>
              )}
            </button>
          </div>
        </header>
        <main>
          {tab === "today" ? (
            <div className={`today-page ${result ? "has-result" : ""}`}>
              <section className="hero">
                <div className="hero-kicker">
                  <span /> FOR YOUR NEXT GOOD MEAL
                </div>
                <h1>
                  今天<span className="hero-red">吃什么</span>？
                  <span className="hero-spark">✳</span>
                </h1>
                <p className="hero-description">
                  把纠结留给我，把好好吃饭留给你。
                </p>
              </section>
              <section className="composer-section" aria-label="饮食推荐需求">
                {mode === "demo" && (
                  <div className="demo-notice">
                    <Sparkles size={15} />
                    <span>
                      <strong>示例演示</strong> ·
                      使用其他高校公开历史价目表，非店家当前菜单。
                      {personalAiConfigured
                        ? "已启用真实 AI 推荐。"
                        : "可先浏览示例；配置个人API后启用AI推荐。"}
                    </span>
                  </div>
                )}
                <form
                  className={`composer ${busy ? "composer-busy" : ""}`}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void recommend();
                  }}
                >
                  <label className="sr-only" htmlFor="meal-request">
                    描述这顿想吃什么
                  </label>
                  <textarea
                    id="meal-request"
                    ref={inputRef}
                    value={voice.value}
                    readOnly={voice.active}
                    disabled={busy}
                    maxLength={1000}
                    rows={3}
                    placeholder="比如，20元以内，想吃米饭，今天不想吃面……"
                    onChange={(event) => setMessage(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void recommend();
                      }
                    }}
                  />
                  <div className="composer-bottom">
                    <span className="composer-hint">
                      <Sparkles size={15} />
                      {busy
                        ? "正在筛选这一餐的好选择…"
                        : mode === "demo"
                          ? "从网络历史示例菜单中选择"
                          : "从你的口味，找到这一餐的答案"}
                    </span>
                    <div className="composer-actions">
                      <VoiceButton voice={voice} disabled={busy} />
                      <button
                      className="submit-button"
                      type="submit"
                      disabled={busy||voice.active||!viewerReady||!aiReady}
                    >
                      {busy ? (
                        <LoaderCircle size={17} className="spin" />
                      ) : (
                        <>
                          <span>帮我决定</span>
                          <ArrowUp size={17} />
                        </>
                      )}
                      </button>
                    </div>
                  </div>
                  <VoiceStatus voice={voice} />
                </form>
                <MealComposer type={recommendationType} composition={composition} disabled={busy} fulfillment={fulfillment}
                  onType={type=>{setRecommendationType(type);setSeenBundleIds([]);setSeenIds([]);}}
                  onChange={value=>{setComposition(value);setSeenBundleIds([]);}}/>
                <fieldset className="filters" disabled={busy}>
                  <legend className="sr-only">筛选条件</legend>
                  <div className="fulfillment-toggle" role="group" aria-label="取餐方式">
                    <button type="button" aria-pressed={fulfillment==="pickup"} className={fulfillment==="pickup"?"on":""} onClick={()=>setFulfillment("pickup")}>
                      <MapPin size={14} /> 自提
                    </button>
                    <button type="button" aria-pressed={fulfillment==="delivery"} className={fulfillment==="delivery"?"on":""} onClick={()=>setFulfillment("delivery")}>
                      <ShoppingBag size={14} /> 外卖
                    </button>
                  </div>
                  <FilterDropdown
                    label="每餐预算" icon={<Wallet size={15} />} disabled={busy}
                    value={constraints.budget === null ? "" : String(constraints.budget)}
                    onChange={value => editConstraints({ budget: value ? Number(value) : null })}
                    options={[
                      { value: "", label: "预算不限" },
                      ...[10, 15, 20, 25, 30, 40, 50,
                        ...(constraints.budget !== null && ![10, 15, 20, 25, 30, 40, 50].includes(constraints.budget) ? [constraints.budget] : []),
                      ].sort((a, b) => a - b).map(value => ({ value: String(value), label: value + "元以内" })),
                    ]}
                  />
                  <FilterDropdown
                    label="口味" icon={<Leaf size={15} />} disabled={busy}
                    value={constraints.spice}
                    onChange={value => editConstraints({ spice: value as Constraints["spice"],allowUnknownSpice:false })}
                    options={[
                      { value: "any", label: "口味不限" },
                      { value: "none", label: "不辣" },
                      { value: "mild", label: "微辣" },
                      { value: "hot", label: "辣味" },
                    ]}
                  />
                  <button
                    className={`filter-select ${activeCount ? "selected" : ""}`}
                    type="button"
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                  >
                    <ShieldCheck size={15} />
                    忌口与过敏
                    {activeCount > 0 && (
                      <span className="filter-count">{activeCount}</span>
                    )}
                    <ChevronDown size={12} />
                  </button>
                  <FilterDropdown
                    label="食堂" icon={<MapPin size={15} />} disabled={busy}
                    value={constraints.canteen || ""}
                    onChange={value => editConstraints({ canteen: value || null })}
                    options={[{ value: "", label: "全部食堂" }, ...(catalog?.canteens || []).map(value => ({ value, label: value }))]}
                  />
                  <button
                    className="reset-filters"
                    type="button"
                    aria-label="重置筛选条件"
                    onClick={() => {
                      editConstraints({ ...defaultConstraints });
                      setAvoidText("");
                      setAllergyText("");
                    }}
                  >
                    <RotateCcw size={14} />
                  </button>
                </fieldset>
                {filtersOpen && (
                  <div className="diet-panel">
                    <label>
                      不喜欢或不吃的食材
                      <input
                        value={avoidText}
                        disabled={busy}
                        placeholder="例如：香菜、猪肉"
                        onChange={(event) => {
                          setAvoidText(event.target.value);
                          editConstraints({
                            avoid: event.target.value
                              .split(/[、，,\s]+/)
                              .filter(Boolean)
                              .slice(0, 15),
                          });
                        }}
                      />
                    </label>
                    <label>
                      明确过敏的食材
                      <input
                        value={allergyText}
                        disabled={busy}
                        placeholder="例如：花生、鸡蛋"
                        onChange={(event) => {
                          setAllergyText(event.target.value);
                          editConstraints({
                            allergies: event.target.value
                              .split(/[、，,\s]+/)
                              .filter(Boolean)
                              .slice(0, 15),
                          });
                        }}
                      />
                    </label>
                    <p>
                      <ShieldCheck size={13} />
                      有过敏条件时，仅检索已核实食材的菜单；就餐前请向窗口确认交叉接触情况。
                    </p>
                    {constraints.exclude.length > 0 && (
                      <button
                        className="text-button"
                        onClick={() => editConstraints({ exclude: [] })}
                      >
                        清除类别排除：{constraints.exclude.join("、")}{" "}
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
                {constraints.spice!=="any"&&<div className="spice-help"><p>辣度按餐品标注筛选；已核实分类的饮品单独保留，不将未知餐品当作不辣。</p><label><input type="checkbox" disabled={busy} checked={constraints.allowUnknownSpice===true} onChange={e=>editConstraints({allowUnknownSpice:e.target.checked})}/>包含辣度待确认餐品（取餐前向窗口询问）</label></div>}
                {constraints.store&&<button className="text-button" onClick={()=>editConstraints({store:null})}>指定店家：{constraints.store} · 点击取消</button>}
                {!personalAiConfigured&&<button className="text-button api-setup-entry" disabled={busy||!viewerReady||!aiReady} onClick={()=>viewer?openApi():openLogin()}>{viewer?"配置我的 API，启用 AI 推荐 →":"登录并配置自己的 API →"}</button>}
                {aiSettings?.error&&<p className="personal-caption" role="status">{aiSettings.error}</p>}
                <div className="composer-footnote">
                  <ShieldCheck size={12} />
                  {mode === "demo"
                    ? "演示与真实菜单分开，真实推荐只使用人工确认的数据。"
                    : "真实菜单 · 明确预算 · 尊重忌口"}
                  <span>Enter 发送 / Shift + Enter 换行</span>
                </div>
              </section>
              {error && (
                <div className="error-banner" role="alert">
                  <span>{error}</span>
                  {viewer&&<button disabled={busy} onClick={openApi}>我的 API</button>}
                  <button
                    disabled={busy}
                    onClick={() =>
                      lastRequest
                        ? void recommend(lastRequest.text, lastRequest.refresh, lastRequest.composition, lastRequest.recommendationType)
                        : window.location.reload()
                    }
                  >
                    重试
                  </button>
                </div>
              )}
              {!busy&&<PersonalizedPicks mode={mode} constraints={constraints} onLeave={rememberMeal}/>}
              <RecommendProgress progress={progress} busy={busy} failed={requestFailed} cancelled={cancelled} onCancel={cancelRecommendation}/>
              {!result && !busy && (
                <section className="inspiration">
                  <div className="section-overline">
                    <span />
                    还没想好？从这里开始
                    <span />
                  </div>
                  <div className="prompt-grid">
                    <button
                      className="prompt-card"
                      onClick={() => void recommend("预算20元，想吃米饭")}
                    >
                      <span className="prompt-icon">
                        <Wallet size={19} />
                      </span>
                      <strong>月底也要好好吃</strong>
                      <p>20 元以内，想吃一份米饭</p>
                      <ArrowUpRight size={17} />
                    </button>
                    <button
                      className="prompt-card"
                      onClick={() => void recommend("预算15元，不想吃面")}
                    >
                      <span className="prompt-icon">
                        <Leaf size={19} />
                      </span>
                      <strong>今天不想吃面</strong>
                      <p>15 元以内，换一点新选择</p>
                      <ArrowUpRight size={17} />
                    </button>
                    <button
                      className="prompt-card"
                      onClick={() => void recommend("预算25元，帮我决定吃什么")}
                    >
                      <span className="prompt-icon">
                        <Utensils size={19} />
                      </span>
                      <strong>选择困难，交给你</strong>
                      <p>25 元以内，替我挑三个选择</p>
                      <ArrowUpRight size={17} />
                    </button>
                  </div>
                  <div className="menu-status">
                    <span className="status-dot" />
                    <span>
                      {!catalog
                        ? "正在读取菜单状态…"
                        : mode === "demo"
                          ? `已载入 ${catalog.items.length} 道网络历史示例 · ${personalAiConfigured ? "个人 AI 已配置" : "配置自己的API后启用AI推荐"}`
                          : catalog.items.length
                            ? `已确认 ${catalog.items.length} 道菜单记录${personalAiConfigured ? " · 个人 AI 已就绪" : " · 需在账号菜单配置个人API"}`
                            : "真实菜单待补充，先体验示例，或由维护者导入菜单"}
                    </span>
                    {mode === "live" && catalog?.items.length === 0 && (
                      <button onClick={changeMode}>
                        体验示例 <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                </section>
              )}
              {result && (
                <section
                  className="results-section"
                  ref={resultRef}
                  aria-live="polite"
                >
                  {(busy||requestFailed||cancelled||(result.recommendationType||"single")!==recommendationType||(result.recommendationType==="bundle"&&JSON.stringify(result.composition)!==JSON.stringify(composition)))&&<p className="previous-result-note">上次推荐结果 · 当前设置不会自动改写这份记录。</p>}
                  {result.personalization&&<p className="personal-caption">{result.personalization.reason}</p>}
                  <div className="results-heading">
                    <div>
                      <div className="results-eyebrow">
                        {result.mode === "demo" ? "网络示例" : "真实校园"} ·{" "}
                        {result.engine === "ai" ? "AI 推荐" : "规则筛选"}
                      </div>
                      <h2>
                        {result.status === "ok"
                          ? result.recommendationType==="bundle"?"按你的预设，搭好这一餐":"这一餐，试试这些"
                          : result.status === "clarify"
                            ? "先定一个小预算"
                            : "再找一个好选择"}
                      </h2>
                    </div>
                    {result.status === "ok" && (
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => void recommend("", true)}
                      >
                        <RefreshCw size={14} />
                        {result.recommendationType==="bundle"?"换一套":"换一批"}
                      </button>
                    )}
                  </div>
                  <p className="result-message">{result.message}</p>
                  <div className="constraint-summary">
                    {constraints.budget !== null && (
                      <span>¥{constraints.budget}以内</span>
                    )}
                    {constraints.spice !== "any" && (
                      <span>
                        {
                          { none: "不辣", mild: "微辣", hot: "辣味" }[
                            constraints.spice
                          ]
                        }
                      </span>
                    )}
                    {constraints.avoid.map((x) => (
                      <span key={`avoid-${x}`}>不吃{x}</span>
                    ))}
                    {constraints.allergies.map((x) => (
                      <span key={`allergy-${x}`}>{x}过敏</span>
                    ))}
                    {constraints.exclude.map((x) => (
                      <span key={`exclude-${x}`}>不想吃{x}</span>
                    ))}
                  </div>
                  {result.recommendationType==="bundle"&&((result.bundles?.length||0)>0||(result.mainOnlyBundles?.length||0)>0)?
                    <BundleResults bundles={result.bundles?.length?result.bundles:result.mainOnlyBundles||[]} mode={result.mode} fallback={!result.bundles?.length} onEnter={()=>rememberMeal()} strategies={result.strategies} fulfillment={result.fulfillment??fulfillment}
                      engine={result.engine} disabled={busy}
                      onChooseFallback={()=>{const main={main:result.composition?.main||1,snack:0,drink:0,soup:0,dessert:0};setComposition(main);setSeenBundleIds([]);setRecommendationType("bundle");void recommend("",false,main,"bundle");}}/>
                  :result.items.length > 0 ? (
                    <div className="food-grid">
                      {result.items.map((item, index) =>
                        renderCard(item, result.mode, index),
                      )}
                    </div>
                  ) : (
                    <div className="empty-result">
                      <Soup size={34} />
                      <p>
                        {result.status === "clarify"
                          ? "给我一个范围，少一点纠结。"
                          : "保留你的偏好，调整后再试一次。"}
                      </p>
                      {result.status === "empty" && (
                        <button
                          className="text-button"
                          onClick={() => {
                            setSeenIds([]);setSeenBundleIds([]);
                            setResult(null);
                            inputRef.current?.focus();
                          }}
                        >
                          重置本轮推荐 <ArrowUpRight size={14} />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="followups">
                    <span>再调整一下</span>
                    {result.suggestions.map((text) => (
                      <button
                        key={text}
                        onClick={() => {
                          if (text === "调整筛选条件") {
                            setFiltersOpen(true);
                            inputRef.current?.focus();
                          } else void recommend(text);
                        }}
                      >
                        {text}
                        <ArrowUpRight size={12} />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : tab === "favorites" ? (
            <section className="collection-page">
              <div className="collection-header">
                <div className="results-eyebrow">YOUR LITTLE FOOD LIST</div>
                <h1>把喜欢的，留给下一餐。</h1>
                <p>收藏保存在当前浏览器，示例与真实菜单都有清晰标注。</p>
              </div>
              <div className="collection-toolbar">
                <span>{favorites.length} 个好选择</span>
                {favorites.length > 0 && (
                  <button
                    className="text-button"
                    onClick={() => setFavorites([])}
                  >
                    <Trash2 size={14} />
                    清空收藏
                  </button>
                )}
              </div>
              {favorites.length ? (
                <div className="food-grid">
                  {favorites.map((item, index) =>
                    renderCard(item, item.savedMode, index),
                  )}
                </div>
              ) : (
                <div className="large-empty">
                  <Bookmark size={36} />
                  <h2>好吃的灵感，还在路上。</h2>
                  <p>推荐卡片上的收藏按钮，可以留住你的下一餐。</p>
                  <button
                    className="primary-button"
                    onClick={() => navigate("today")}
                  >
                    去找点好吃的 <ArrowUpRight size={15} />
                  </button>
                </div>
              )}
            </section>
          ) : (
            <section className="collection-page">
              <div className="collection-header">
                <div className="results-eyebrow">A LITTLE MEAL JOURNAL</div>
                <h1>每次纠结，都有迹可循。</h1>
                <p>最近 30 次推荐保存在当前浏览器，点击即可回看。</p>
              </div>
              <div className="collection-toolbar">
                <span>{visibleHistory.length} 次推荐记录</span>
                {visibleHistory.length > 0 && (
                  <button
                    className="text-button"
                    onClick={() => setHistory([])}
                  >
                    <Trash2 size={14} />
                    清空记录
                  </button>
                )}
              </div>
              {visibleHistory.length ? (
                <div className="history-list">
                  {visibleHistory.map((entry) => (
                    <article className="history-item" key={entry.id}>
                      <span className="history-icon">
                        <Clock3 size={19} />
                      </span>
                      <button
                        className="history-main"
                        onClick={() => {
                          setMode(entry.response.mode);
                          setResultOwner(entry.owner||owner);setResult(entry.response);
                          setRecommendationType(entry.response.recommendationType||"single");
                          setComposition(entry.response.composition||{...defaultComposition});
                          setSeenBundleIds(entry.response.seenBundleIds||[]);setProgress(null);setRequestFailed(false);setCancelled(false);
                          setFulfillment(entry.response.fulfillment??"pickup");
                          setConstraints(entry.response.constraints);
                          setSeenIds(entry.response.seenIds);
                          setAvoidText(
                            entry.response.constraints.avoid.join("、"),
                          );
                          setAllergyText(
                            entry.response.constraints.allergies.join("、"),
                          );
                          setError("");
                          setTab("today");
                        }}
                      >
                        <strong>{entry.message}</strong>
                        <p>
                          {entry.response.recommendationType==="bundle"?entry.response.bundles?.map(b=>b.items.map(i=>i.dish.name+"×"+i.quantity).join("＋")).join(" · "):entry.response.items.map((x) => x.name).join(" · ")}
                        </p>
                        <span>
                          {new Date(entry.at).toLocaleString("zh-CN", {
                            timeZone: "Asia/Shanghai",
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}{" "}
                          ·{" "}
                          {entry.response.mode === "demo"
                            ? "示例演示"
                            : "真实菜单"}
                        </span>
                      </button>
                      <div className="history-dish-links">
                        {(entry.response.recommendationType==="bundle"?Array.from(new Map((entry.response.bundles||[]).flatMap(b=>b.items.map(i=>[i.dish.id,i.dish] as const))).values()):entry.response.items).map((dish) => (
                          <Link
                            key={dish.id}
                            href={`/dishes/${encodeURIComponent(dish.id)}?mode=${entry.response.mode}`}
                            onClick={() => {
                              rememberMeal();
                              try {
                                sessionStorage.setItem(
                                  "campus-bites:detail-return",
                                  "1",
                                );
                              } catch {}
                            }}
                          >
                            {dish.name} ↗
                          </Link>
                        ))}
                      </div>
                      <button
                        className="icon-button"
                        aria-label={`删除记录：${entry.message}`}
                        onClick={() =>
                          setHistory((previous) =>
                            previous.filter((x) => x.id !== entry.id),
                          )
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="large-empty">
                  <History size={36} />
                  <h2>从今天的第一餐开始。</h2>
                  <p>让每一次推荐，都成为下一次选择的灵感。</p>
                  <button
                    className="primary-button"
                    onClick={() => navigate("today")}
                  >
                    开启第一餐 <ArrowUpRight size={15} />
                  </button>
                </div>
              )}
            </section>
          )}
        </main>
        <footer className="page-footer">
          <span>
            今天吃什么 <span className="footer-star">✳</span>{" "}
            好好吃饭，好好生活。
          </span>
          <span>认真对待每一餐</span>
        </footer>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
