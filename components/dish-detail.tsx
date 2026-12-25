"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  MapPin,
  ThumbsUp,
  ThumbsDown,
  Plus,
  X,
  LoaderCircle,
  Soup,
  MessageCircle,
  Check,
} from "lucide-react";
import { trackBehavior } from "@/lib/behavior-client";
import { userApi } from "./email-login";
import { useViewer } from "./user-provider";
import AppSidebar, { useSidebar, SidebarToggle } from "./app-sidebar";
import type { MenuItem } from "@/lib/types";
import {
  normalizeTag,
  tagLabelSchema,
  type FeedbackSummary,
  type OwnFeedback,
  type TagCount,
} from "@/lib/feedback-types";
type Detail = {
  dish: MenuItem;
  mode: "demo" | "live";
  feedbackSummary: FeedbackSummary;
  tags: TagCount[];
};
export default function DishDetail({
  id,
  mode,
}: {
  id: string;
  mode: "demo" | "live";
}) {
  const [data, setData] = useState<Detail | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [custom, setCustom] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [failedImage, setFailedImage] = useState(false);
  const [mine, setMine] = useState<OwnFeedback>({ reaction: 0, tags: [] });
  const { user, openLogin, agentReturn } = useViewer();
  const [returnHref, setReturnHref] = useState("/");
  useEffect(() => {
    if (agentReturn.current) return;
    try {
      if (sessionStorage.getItem("campus-bites:detail-return") === "1") setReturnHref("/classic?restore=1");
    } catch { /* Session storage may be unavailable. */ }
  }, [agentReturn]);
  const viewed=useRef("");
  useEffect(()=>{if(data?.dish.id&&user){const key=`${user.id}:${mode}:${id}`;if(viewed.current!==key){viewed.current=key;trackBehavior(id,mode,"view");}}},[data?.dish.id,user?.id,id,mode]);
  const sidebar = useSidebar();
  const router = useRouter();
  const dirty = useRef(false),
    lock = useRef(false);
  const previousUser = useRef<string | null>(null);
  const endpoint = `/api/dishes/${encodeURIComponent(id)}`;
  const suffix = `?mode=${mode}`;
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await userApi(endpoint + suffix));
    } catch (e) {
      setError(e instanceof Error ? e.message : "菜品读取失败。");
    } finally {
      setLoading(false);
    }
  }, [endpoint, suffix]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!user) {
      setMine({ reaction: 0, tags: [] });
      if (previousUser.current) {
        dirty.current = false;
        setSelected([]);
      }
      previousUser.current = null;
      return;
    }
    if (previousUser.current && previousUser.current !== user.id) {
      dirty.current = false;
      setSelected([]);
      setMine({ reaction: 0, tags: [] });
    }
    previousUser.current = user.id;
    let active = true;
    userApi(endpoint + "/feedback" + suffix)
      .then((result) => {
        if (active) {
          setMine(result.mine);
          if (!dirty.current)
            setSelected(
              result.mine.tags.map((x: { label: string }) => x.label),
            );
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [user, endpoint, suffix]);
  async function save(input: { reaction?: number; labels?: string[] }) {
    if (!user) {
      openLogin();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await userApi(endpoint + "/feedback" + suffix, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      setMine(result.mine);
      setData((previous) =>
        previous
          ? {
              ...previous,
              feedbackSummary: result.feedbackSummary,
              tags: result.tags,
            }
          : previous,
      );
      if (input.labels) {
        dirty.current = false;
        setSelected(result.mine.tags.map((x: { label: string }) => x.label));
        setNotice("口味评价已保存，新标签审核通过后会公开统计。");
      } else setNotice("评价已更新。");
    } catch (e) {
      const message = e instanceof Error ? e.message : "评价提交失败。";
      setError(message);
      if (/登录/.test(message)) {
        openLogin();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function toggle(label: string) {
    setError("");
    const exists = selected.some(
      (x) => normalizeTag(x) === normalizeTag(label),
    );
    if (exists) {
      dirty.current = true;
      setSelected(
        selected.filter((x) => normalizeTag(x) !== normalizeTag(label)),
      );
      return;
    }
    if (selected.length >= 3) {
      setError("每道菜最多选择三个口味标签。");
      return;
    }
    dirty.current = true;
    setSelected([...selected, label]);
  }
  function addCustom() {
    const parsed = tagLabelSchema.safeParse(custom);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    if (selected.some((x) => normalizeTag(x) === normalizeTag(parsed.data))) {
      setError("你已经选择了这个标签。");
      return;
    }
    if (selected.length >= 3) {
      setError("每道菜最多选择三个口味标签。");
      return;
    }
    dirty.current = true;
    setSelected([...selected, parsed.data]);
    setCustom("");
    setError("");
  }
  const dish = data?.dish;
  return (
    <div className={`${sidebar.shellClass} detail-frame`}>
      <AppSidebar
        sidebar={sidebar}
        onNewMeal={() => router.push("/?new=1")}
        onNavigate={(tab) => router.push(tab === "today" ? "/" : `/classic?restore=1&tab=${tab}`)}
      />
      <div className="main-shell">
        <main className="dish-shell">
          <header className="dish-header">
            <div className="dish-nav-heading">
              <SidebarToggle sidebar={sidebar} />
              <span>这一餐的好选择</span>
            </div>
            <div className="dish-header-actions">
              <Link className="text-button" href={returnHref}>
                <ArrowLeft size={15} />
                返回这一餐
              </Link>
            </div>
          </header>
          {loading ? (
            <div className="detail-loading" role="status">
              <LoaderCircle className="spin" size={26} />
              正在找回这道菜的资料…
            </div>
          ) : !dish ? (
            <section className="detail-empty">
              <Soup size={36} />
              <h1>这道菜暂时找不到了</h1>
              <p>{error}</p>
              <button className="secondary-button" onClick={() => void load()}>
                重试
              </button>
              <Link href={returnHref} className="primary-button">
                回去看看其他选择
              </Link>
            </section>
          ) : (
            <>
              <section className="dish-hero">
                <div className="dish-visual">
                  {dish.image_url && !failedImage ? (
                    <img
                      src={dish.image_url}
                      alt={`${dish.name}的类别示意图，非窗口实拍`}
                      onError={() => setFailedImage(true)}
                    />
                  ) : (
                    <div className="dish-photo-empty">
                      <Soup size={72} strokeWidth={1} />
                      <span>等待这道菜的实拍照片</span>
                    </div>
                  )}
                  <span className="dish-photo-caption">
                    {dish.image_url && !failedImage
                      ? "示意图 · 非窗口实拍"
                      : "暂无实拍图"}
                  </span>
                </div>
                <div className="dish-intro">
                  <p className="detail-kicker">A DISH, A LITTLE STORY</p>
                  <div className="dish-mode">
                    {mode === "demo" ? "网络历史示例" : "真实校园菜单"}
                  </div>
                  <h1>{dish.name}</h1>
                  <p className="dish-address">
                    <MapPin size={17} />
                    {dish.canteen}
                    {dish.location ? ` · ${dish.location}` : " · 窗口待核实"}
                  </p>
                  <div className="dish-price">
                    {dish.price === null ? (
                      <span>价格待核实</span>
                    ) : (
                      <>
                        <small>¥</small>
                        {dish.price}
                        <span>/ {dish.portion || "份"}</span>
                      </>
                    )}
                  </div>
                  <p className="detail-note">
                    {mode === "demo"
                      ? "来自其他高校的历史价目表，仅供演示，不代表店家当前售价。"
                      : "价格以最近核实菜单为依据，请以窗口当日公示为准。"}
                  </p>
                  <div className="dish-facts">
                    <span>
                      {dish.spice
                        ? { none: "不辣", mild: "微辣", hot: "辣味" }[
                            dish.spice
                          ]
                        : "辣度待核实"}
                    </span>
                    <span>
                      {dish.ingredients_verified
                        ? "食材已人工核实"
                        : "食材待核实"}
                    </span>
                    <span>
                      资料核实：
                      {new Date(dish.verified_at).toLocaleDateString("zh-CN", {
                        timeZone: "Asia/Shanghai",
                      })}
                    </span>
                  </div>
                </div>
              </section>
              <section className="dish-community">
                <div className="detail-section-heading">
                  <div>
                    <p className="detail-kicker">TASTE, TOGETHER</p>
                    <h2>你吃起来，是什么感觉？</h2>
                    <p className="detail-muted">
                      留下真实感受，帮下一位同学选好这一餐。
                    </p>
                  </div>
                  <MessageCircle size={29} strokeWidth={1.3} />
                </div>
                {!data.feedbackSummary.available ? (
                  <p className="detail-note">
                    口味评价服务尚未配置，当前仅可浏览菜单。
                  </p>
                ) : (
                  <>
                    <div className="reaction-row">
                      <button
                        aria-pressed={mine.reaction === 1}
                        className={`reaction-button ${mine.reaction === 1 ? "active" : ""}`}
                        disabled={busy}
                        onClick={() =>
                          void save({ reaction: mine.reaction === 1 ? 0 : 1 })
                        }
                      >
                        <ThumbsUp size={19} />
                        <span>喜欢这道菜</span>
                        <strong>{data.feedbackSummary.likes}</strong>
                      </button>
                      <button
                        aria-pressed={mine.reaction === -1}
                        className={`reaction-button dislike ${mine.reaction === -1 ? "active" : ""}`}
                        disabled={busy}
                        onClick={() =>
                          void save({ reaction: mine.reaction === -1 ? 0 : -1 })
                        }
                      >
                        <ThumbsDown size={19} />
                        <span>不太合口味</span>
                        <strong>{data.feedbackSummary.dislikes}</strong>
                      </button>
                    </div>
                    <div className="taste-editor">
                      <div className="taste-heading">
                        <h3>给它几个口味标签</h3>
                        <span>最多 3 个 · 当前 {selected.length}/3</span>
                      </div>
                      <div className="taste-options">
                        {data.tags.map((tag) => (
                          <button
                            key={tag.id}
                            aria-pressed={selected.some(
                              (x) =>
                                normalizeTag(x) === normalizeTag(tag.label),
                            )}
                            disabled={busy}
                            className={
                              selected.some(
                                (x) =>
                                  normalizeTag(x) === normalizeTag(tag.label),
                              )
                                ? "selected"
                                : ""
                            }
                            onClick={() => toggle(tag.label)}
                          >
                            {tag.label}
                            <small>{tag.count} 人</small>
                          </button>
                        ))}
                      </div>
                      <div className="custom-tag-entry">
                        <input
                          aria-label="自定义口味标签"
                          maxLength={24}
                          placeholder="还有别的感受？添加2～12字标签"
                          value={custom}
                          disabled={busy}
                          onChange={(e) => setCustom(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              addCustom();
                            }
                          }}
                        />
                        <button
                          className="secondary-button"
                          disabled={busy || !custom.trim()}
                          onClick={addCustom}
                        >
                          <Plus size={15} />
                          添加
                        </button>
                      </div>
                      <p className="detail-note">
                        新标签先由维护者审核，再进入公开统计。
                      </p>
                      <div className="chosen-tags">
                        {selected.map((label) => {
                          const own = mine.tags.find(
                            (x) =>
                              normalizeTag(x.label) === normalizeTag(label),
                          );
                          const publicTag = data.tags.some(
                            (x) =>
                              normalizeTag(x.label) === normalizeTag(label),
                          );
                          return (
                            <button
                              key={label}
                              disabled={busy}
                              onClick={() => toggle(label)}
                            >
                              {label}
                              <small>
                                {own?.status === "rejected"
                                  ? "未通过审核"
                                  : !publicTag
                                    ? "待审核"
                                    : ""}
                              </small>
                              <X size={12} />
                            </button>
                          );
                        })}
                      </div>
                      <button
                        className="primary-button"
                        disabled={busy}
                        onClick={() => void save({ labels: selected })}
                      >
                        {busy ? (
                          <LoaderCircle className="spin" size={15} />
                        ) : (
                          <Check size={15} />
                        )}
                        提交口味评价
                      </button>
                    </div>
                  </>
                )}
                {error && (
                  <p className="error-banner" role="alert">
                    {error}
                  </p>
                )}
                {notice && (
                  <p className="feedback-notice" role="status">
                    {notice}
                  </p>
                )}
                <p className="community-disclaimer">
                  口味标签来自用户主观评价，不代表已核实的配料、辣度或过敏信息。
                </p>
              </section>
              <section className="dish-provenance">
                <p className="detail-kicker">KNOW WHAT YOU EAT</p>
                <h2>每道菜，都有出处。</h2>
                <p>{dish.source_label}</p>
                {dish.source_date && <p>资料发布日期：{dish.source_date}</p>}
                <p>
                  {dish.ingredients.length
                    ? `食材标注：${dish.ingredients.join("、")}`
                    : "尚无完整食材记录。过敏或有严格忌口时，请向窗口进一步确认。"}
                </p>
                <div>
                  {dish.source_url && (
                    <a href={dish.source_url} target="_blank" rel="noreferrer">
                      查看菜单来源 <ArrowUpRight size={14} />
                    </a>
                  )}
                  {dish.image_source && (
                    <a
                      href={dish.image_source}
                      target="_blank"
                      rel="noreferrer"
                    >
                      查看示意图来源 <ArrowUpRight size={14} />
                    </a>
                  )}
                </div>
              </section>
            </>
          )}
          <footer className="dish-footer">
            今天吃什么 ✳ 好好吃饭，好好生活。
          </footer>
        </main>
      </div>
    </div>
  );
}
