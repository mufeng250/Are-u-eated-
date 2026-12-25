"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bookmark,
  ChevronUp,
  Coffee,
  History,
  LogOut,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings2,
  Utensils,
  Store,
  ReceiptText,
} from "lucide-react";
import { PersonalizationControls } from "./personalized-picks";
import { Brand } from "./brand";
import { useViewer } from "./user-provider";
import { useCart } from "./cart-provider";
export type SidebarTab = "today" | "favorites" | "history" | "browse" | "orders" | "agent";
const PREFERENCE = "campus-bites:sidebar-collapsed:v1";
function useSidebarState() {
  const [collapsed, setCollapsed] = useState(false),
    [mobileOpen, setMobileOpen] = useState(false),
    [mobile, setMobile] = useState(false);
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(PREFERENCE) === "true");
    } catch {}
    const query = window.matchMedia("(max-width: 800px)");
    const update = () => {
      setMobile(query.matches);
      if (!query.matches) setMobileOpen(false);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  function toggleDesktop() {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(PREFERENCE, String(next));
      } catch {}
      return next;
    });
  }
  const toggle = () => {
    if (mobile) setMobileOpen((current) => !current);
    else toggleDesktop();
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.ctrlKey && event.shiftKey && event.code === "Backslash") {
        event.preventDefault();
        toggle();
      } else if (event.key === "Escape") setMobileOpen(false);
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [mobile]);
  useEffect(() => {
    if (!mobile || !mobileOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobile, mobileOpen]);
  return {
    collapsed,
    mobileOpen,
    mobile,
    toggle,
    closeMobile: () => setMobileOpen(false),
    shellClass: `app-shell ${collapsed ? "sidebar-collapsed" : ""}`,
  };
}
export type SidebarControls = ReturnType<typeof useSidebarState>;
const SidebarContext = createContext<SidebarControls | null>(null);
export function SidebarProvider({ children }: { children: ReactNode }) {
  const state = useSidebarState();
  return (
    <SidebarContext.Provider value={state}>{children}</SidebarContext.Provider>
  );
}
export function useSidebar() {
  const state = useContext(SidebarContext);
  if (!state) throw new Error("SidebarProvider is required");
  return state;
}
export function SidebarToggle({ sidebar }: { sidebar: SidebarControls }) {
  const closed = sidebar.mobile ? !sidebar.mobileOpen : sidebar.collapsed;
  return (
    <button
      className="sidebar-toggle icon-button"
      aria-label={closed ? "显示侧边栏" : "隐藏侧边栏"}
      title="显示/隐藏侧边栏 (Ctrl+Shift+\\)"
      aria-controls="app-sidebar"
      aria-expanded={!closed}
      onClick={sidebar.toggle}
    >
      {closed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
    </button>
  );
}
function SidebarAccount() {
  const { user, ready, error, refresh, openLogin, logout,openApi,aiBusy } = useViewer();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => {
    setOpen(false);
  }, [user?.id]);
  async function exit() {
    setBusy(true);
    setFailure("");
    try {
      await logout();
      setOpen(false);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "退出失败，请重试。");
    } finally {
      setBusy(false);
    }
  }
  const title = !ready
    ? "读取账号…"
    : error && !user
      ? "账号暂不可用"
      : user
        ? user.email
        : "登录账号";
  return (
    <div className="sidebar-account" ref={root}>
      {open && (
        <section
          className="account-popover"
          role="region"
          aria-label="账号菜单"
        >
          <div className="account-menu-title">
            {user ? "我的账号" : "登录账号"}
          </div>
          {user && <><p>{user.email}</p><button disabled={busy||aiBusy} onClick={()=>{setOpen(false);openApi();}}><Settings2 size={15}/>我的 API</button><PersonalizationControls key={user.id}/></>}
          {(error || failure) && (
            <p className="account-error" role="alert">
              {failure || error}
            </p>
          )}
          {error && (
            <button disabled={busy} onClick={() => void refresh()}>
              <RefreshCw size={15} />
              重试读取账号
            </button>
          )}
          {user ? (
            <button disabled={busy} onClick={() => void exit()}>
              <LogOut size={15} />
              {busy ? "正在退出…" : "退出登录"}
            </button>
          ) : (
            <button
              onClick={() => {
                setOpen(false);
                openLogin();
              }}
            >
              邮箱密码／验证码登录
            </button>
          )}
        </section>
      )}
      <button
        className="campus-profile account-trigger"
        disabled={!ready}
        aria-label={user ? `${user.email}，账号菜单` : "邮箱登录"}
        aria-expanded={open}
        onClick={() => {
          if (!user && !error) {
            openLogin();
            return;
          }
          setOpen((value) => !value);
        }}
        title={title}
      >
        <span className={`campus-avatar ${user ? "is-authenticated" : ""}`}>
          {user ? user.email.slice(0, 2).toUpperCase() : "饭"}
        </span>
        <span className="account-copy sidebar-text">
          <strong>{title}</strong>
          <span>{user ? "好好吃饭，好好生活" : "登录后留下你的口味"}</span>
        </span>
        <ChevronUp size={14} className="account-chevron sidebar-text" />
      </button>
    </div>
  );
}
export default function AppSidebar({
  sidebar,
  active = "today",
  favoriteCount,
  busy = false,
  onNavigate,
  onNewMeal,
  onLeave,
}: {
  sidebar: SidebarControls;
  active?: SidebarTab;
  favoriteCount?: number;
  busy?: boolean;
  onNavigate: (tab: "today" | "favorites" | "history") => void;
  onNewMeal: () => void;
  onLeave?: () => void;
}) {
  const [storedFavorites, setStoredFavorites] = useState(0);
  const { mode: shoppingMode } = useCart();
  useEffect(() => {
    if (favoriteCount !== undefined) return;
    try {
      const rows = JSON.parse(
        localStorage.getItem("campus-bites:favorites:v1") || "[]",
      );
      setStoredFavorites(Array.isArray(rows) ? Math.min(rows.length, 100) : 0);
    } catch {}
  }, [favoriteCount]);
  const count = favoriteCount ?? storedFavorites;
  return (
    <>
      {sidebar.mobileOpen && (
        <button
          className="sidebar-scrim"
          aria-label="关闭侧边栏"
          onClick={sidebar.closeMobile}
        />
      )}
      <aside
        id="app-sidebar"
        className={`sidebar ${sidebar.mobileOpen ? "is-open" : ""}`}
        aria-label="网站侧边栏"
      >
        <div className="sidebar-header">
          <Link
            className="brand-link"
            href="/"
            aria-label="今天吃什么首页"
            onClick={sidebar.closeMobile}
          >
            <Brand />
          </Link>
          <SidebarToggle sidebar={sidebar} />
        </div>
        <div className="sidebar-content">
          <button
            className="new-meal"
            onClick={() => {
              sidebar.closeMobile();
              onNewMeal();
            }}
            disabled={busy}
            title="开启新的一餐"
            aria-label="开启新的一餐"
          >
            <Plus size={17} />
            <span className="sidebar-text">开启新的一餐</span>
            <span className="sidebar-text new-meal-arrow">↗</span>
          </button>
          <div className="nav-caption sidebar-text">我的食事</div>
          <nav aria-label="主导航">
            <Link href={`/browse?mode=${shoppingMode}`} className={`nav-item ${active === "browse" ? "active" : ""}`} title="店家总览" onClick={()=>{onLeave?.();sidebar.closeMobile();}}><Store size={17}/><span className="sidebar-text">店家总览</span></Link>
            <Link href="/map" className="nav-item" title="校园地图" onClick={()=>{onLeave?.();sidebar.closeMobile();}}><MapPin size={17}/><span className="sidebar-text">校园地图</span></Link>
            <Link href={`/orders?mode=${shoppingMode}`} className={`nav-item ${active === "orders" ? "active" : ""}`} title="我的订单" onClick={()=>{onLeave?.();sidebar.closeMobile();}}><ReceiptText size={17}/><span className="sidebar-text">我的订单</span></Link>
            {[
              { tab: "today", text: "今天吃什么", Icon: Utensils },
              { tab: "favorites", text: "我的收藏", Icon: Bookmark },
              { tab: "history", text: "最近吃过的灵感", Icon: History },
            ].map(({ tab, text, Icon }) => (
              <button
                key={tab}
                className={`nav-item ${active === tab ? "active" : ""}`}
                aria-label={text}
                title={text}
                onClick={() => {
                  sidebar.closeMobile();
                  onNavigate(tab as "today" | "favorites" | "history");
                }}
              >
                <Icon size={17} />
                <span className="sidebar-text">{text}</span>
                {tab === "favorites" && count > 0 && (
                  <span className="nav-count sidebar-text">{count}</span>
                )}
                {active === tab && <span className="nav-dot sidebar-text" />}
              </button>
            ))}
          </nav>
          <div className="sidebar-note sidebar-text">
            <div className="note-icon">
              <Coffee size={20} />
            </div>
            <p>
              认真吃饭，
              <br />
              也是校园生活的大事。
            </p>
            <span>愿你每一餐都刚刚好。</span>
            <div className="note-dots">✳</div>
          </div>
        </div>
        <div className="sidebar-bottom">
          <Link
            href="/admin"
            aria-label="菜单维护"
            title="菜单维护"
            onClick={sidebar.closeMobile}
          >
            <Settings2 size={15} />
            <span className="sidebar-text">菜单维护</span>
            <ArrowUpRight size={13} className="sidebar-text" />
          </Link>
          <SidebarAccount />
        </div>
      </aside>
    </>
  );
}
