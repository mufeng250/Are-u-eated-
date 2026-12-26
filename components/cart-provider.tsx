"use client";
import { createContext, useContext, useEffect, useState, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ShoppingBag, X, Plus, Minus, Trash2 } from "lucide-react";
import { addCartItems, cartLineSchema, restoreCart, subtractPurchased, toCents, yuan, type CartLine, type Mode, type Shop, type DemoOrder } from "@/lib/commerce-types";
import { trackBehavior } from "@/lib/behavior-client";
import { userApi } from "./email-login";
import { useViewer } from "./user-provider";
const KEY = "campus-bites:cart:v1", CLEARED = "campus-bites:paid-carts:v1", PENDING = "campus-bites:pending-cart-orders:v1";
export function releaseCheckout(order: DemoOrder, userId: string) {
    if (order.status === "pending") return;
    try {
        const key = `campus-bites:checkout:${userId}:${order.mode}:${order.storeId}`;
        const saved = JSON.parse(sessionStorage.getItem(key) || "null");
        if (saved?.orderId === order.id) sessionStorage.removeItem(key);
    } catch { /* Browsers can disable session storage. */ }
}
// Use the initiating button, never restored cart counts, to trigger feedback.
function showCartAddition(source?: HTMLElement) {
    if (!source?.isConnected || !Element.prototype.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const target = document.querySelector<HTMLElement>(".cart-launcher");
    if (!target) return;
    const count = target.querySelector("span");
    const pulse = () => count?.animate(
        [{ transform: "scale(1)" }, { transform: "scale(1.13)" }, { transform: "scale(1)" }],
        { duration: 290, easing: "ease-out" }
    );
    const card = source.closest(".store-menu-item, .bundle-card, .agent-plan-card");
    const image = card?.querySelector<HTMLImageElement>("img");
    const start = source.getBoundingClientRect();
    if (!image?.complete || !image.naturalWidth || start.bottom < 0 || start.top > innerHeight || target.matches("[aria-expanded=true]")) {
        pulse();
        return;
    }
    const end = target.getBoundingClientRect();
    const dx = end.left + end.width / 2 - start.left - start.width / 2;
    const dy = end.top + end.height / 2 - start.top - start.height / 2;
    const thumb = new Image();
    thumb.className = "meal-flight";
    thumb.alt = "";
    thumb.src = image.currentSrc || image.src;
    thumb.style.left = start.left + start.width / 2 - 21 + "px";
    thumb.style.top = start.top + start.height / 2 - 21 + "px";
    document.body.appendChild(thumb);
    const flight = thumb.animate([
        { transform: "scale(.75)" },
        { transform: "translate(" + dx * .42 + "px," + (dy * .42 - 44) + "px) scale(1)" },
        { transform: "translate(" + dx + "px," + dy + "px) scale(.22)", opacity: .25 }
    ], { duration: 420, easing: "cubic-bezier(.3,.05,.55,1)" });
    flight.onfinish = () => { thumb.remove(); if (target.isConnected) pulse(); };
    flight.oncancel = () => thumb.remove();
}

type CartState = {
    lines: CartLine[];
    mode: Mode;
    setMode: (m: Mode) => void;
    setQuantity: (id: string, mode: Mode, quantity: number, source?: HTMLElement) => void;
    quantity: (id: string, mode: Mode) => number;
    shops: Shop[];
    error: string;
    reload: () => void;
    consume: (order: DemoOrder) => void;
    registerOrder: (id: string) => void;
    ready: boolean;
    loading: boolean;
    addBundle: (items: CartLine[], source?: HTMLElement) => void;
};
const Context = createContext<CartState | null>(null);
export function useCart() { const c = useContext(Context); if (!c)
    throw new Error("CartProvider required"); return c; }
export default function CartProvider({ children }: {
    children: ReactNode;
}) {
    const [lines, setLines] = useState<CartLine[]>([]), [ready, setReady] = useState(false), [mode, setMode] = useState<Mode>("live"), [shops, setShops] = useState<Shop[]>([]), [error, setError] = useState(""), [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(true);
    const {user}=useViewer();
    const pathname = usePathname();
    const linesRef = useRef(lines);
    linesRef.current = lines;
    useEffect(() => {
        try {
            setLines(restoreCart(JSON.parse(localStorage.getItem(KEY) || "[]")));
        }
        catch { }
        setReady(true);
        const update = (e: StorageEvent) => { if (e.key === KEY) {
            try {
                setLines(restoreCart(JSON.parse(e.newValue || "[]")));
            }
            catch { }
        } };
        window.addEventListener("storage", update);
        return () => window.removeEventListener("storage", update);
    }, []);
    useEffect(() => { if (ready)
        try {
            localStorage.setItem(KEY, JSON.stringify(lines));
        }
        catch {
            setError("浏览器无法保存购物车，刷新后可能丢失。");
        } }, [lines, ready]);
    useEffect(() => { const m = new URLSearchParams(window.location.search).get("mode"); if (m === "demo" || m === "live")
        setMode(m); }, [pathname]);
    const hasCartLines = lines.length > 0;
    const routeNeedsStoreCatalog = pathname.startsWith("/browse") || pathname.startsWith("/stores") || pathname.startsWith("/shop") || pathname.startsWith("/checkout");
    const shouldLoadStores = hasCartLines || routeNeedsStoreCatalog;
    // Full store/menu data is only needed once there is something to price in the cart.
    // An empty homepage render must not download every store just to show a "购物车" button.
    useEffect(() => {
        if (!ready) return;
        if (!shouldLoadStores) { setLoading(false); setShops([]); setError(""); return; }
        let active = true; setLoading(true); setShops([]); setError(""); userApi(`/api/stores?mode=${mode}`).then(d => { if (active)
            setShops(d.stores); }).catch(e => { if (active)
            setError(e.message); }).finally(()=>{if(active)setLoading(false);}); return () => { active = false; };
    }, [mode, revision, ready, shouldLoadStores]);
    function setQuantity(id: string, m: Mode, quantity: number, source?: HTMLElement) {
        if (!ready)
            return;
        const q = Math.min(99, Math.max(0, Math.trunc(quantity)));
        if (q && !cartLineSchema.safeParse({ id, mode: m, quantity: q }).success)
            return;
        const old=linesRef.current,previous=old.find(i=>i.id===id&&i.mode===m)?.quantity||0;
        if(q&&!previous&&old.length>=200)return;
        const next=q?previous?old.map(i=>i.id===id&&i.mode===m?{...i,quantity:q}:i):[...old,{id,mode:m,quantity:q}]:old.filter(i=>i.id!==id||i.mode!==m);
        try{localStorage.setItem(KEY,JSON.stringify(next));}catch{setError("浏览器无法保存购物车，请重试。");return;}
        linesRef.current=next;setLines(next);
        if (q > previous) showCartAddition(source);
        if(user&&q>previous)trackBehavior(id,m,"cart");
    }
    function consume(order: DemoOrder) {
        if(order.status==="paid_demo")window.dispatchEvent(new Event("personalization-updated"));
        if (order.status !== "paid_demo")
            return;
        try {
            const cleared: string[] = JSON.parse(localStorage.getItem(CLEARED) || "[]");
            if (cleared.includes(order.id))
                return;
            const pending: string[] = JSON.parse(localStorage.getItem(PENDING) || "[]");
            if (!pending.includes(order.id))
                return;
            const next = subtractPurchased(linesRef.current, order.mode, order.items);
            // Commit both before publishing state; reloading the success page must not subtract twice.
            localStorage.setItem(KEY, JSON.stringify(next));
            localStorage.setItem(CLEARED, JSON.stringify([...cleared, order.id].slice(-500)));
            localStorage.setItem(PENDING, JSON.stringify(pending.filter(id => id !== order.id)));
            linesRef.current = next;
            setLines(next);
        }
        catch {
            setError("演示支付完成；浏览器无法自动清理购物车，请手动核对。");
        }
    }
    function registerOrder(id: string) { try {
        const pending: string[] = JSON.parse(localStorage.getItem(PENDING) || "[]");
        if (!pending.includes(id))
            localStorage.setItem(PENDING, JSON.stringify([...pending, id].slice(-500)));
    }
    catch {
        setError("浏览器无法记录待清理购物车，支付后请手动核对。");
    } }
    function addBundle(items: CartLine[], source?: HTMLElement) {
        if (!ready) throw new Error("购物车正在恢复，请稍后重试。");
        const next = addCartItems(linesRef.current, items);
        try { localStorage.setItem(KEY, JSON.stringify(next)); }
        catch { throw new Error("浏览器无法保存购物车，整套未加入。"); }
        linesRef.current = next; setLines(next);
        showCartAddition(source);
        if(user)for(const row of items)trackBehavior(row.id,row.mode,"cart");
    }
    return <Context.Provider value={{ lines, ready, loading, mode, setMode, setQuantity, quantity: (id, m) => lines.find(l => l.id === id && l.mode === m)?.quantity || 0, shops, error, reload: () => setRevision(v => v + 1), consume, registerOrder, addBundle }}>{children}<FloatingCart /></Context.Provider>;
}
export function Quantity({ id, mode, disabled = false }: {
    id: string;
    mode: Mode;
    disabled?: boolean;
}) {
    const cart = useCart(), q = cart.quantity(id, mode);
    return <div className="quantity-control">
    {q > 0 && <><button type="button" aria-label="减少一份" onClick={() => cart.setQuantity(id, mode, q - 1)}><Minus size={14}/></button><span aria-label="数量">{q}</span></>}
    <button type="button" className="quantity-plus" disabled={disabled || q >= 99 || !cart.ready} aria-label="加入购物车" onClick={(e) => cart.setQuantity(id, mode, q + 1, e.currentTarget)}><Plus size={16}/></button>
  </div>;
}
function FloatingCart() {
    const cart = useCart(), pathname = usePathname(), { loginOpen,apiOpen } = useViewer(), [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    useEffect(() => { setOpen(false); }, [pathname, cart.mode]);
    useEffect(() => { if (!open)
        return; const close = (e: KeyboardEvent) => { if (e.key === "Escape")
        setOpen(false); }; document.addEventListener("keydown", close); root.current?.querySelector<HTMLButtonElement>(".cart-close")?.focus(); return () => document.removeEventListener("keydown", close); }, [open]);
    if (pathname.startsWith("/admin") || pathname.startsWith("/checkout") || loginOpen || apiOpen)
        return null;
    const rows = cart.lines.filter(l => l.mode === cart.mode), count = rows.reduce((n, l) => n + l.quantity, 0);
    const groups = cart.shops.map(shop => ({ ...shop, lines: rows.filter(l => shop.items.some(i => i.id === l.id)) })).filter(s => s.lines.length);
    const missing = rows.filter(l => !cart.shops.some(s => s.items.some(i => i.id === l.id)));
    return <div className="floating-cart-root" ref={root}>
    {open && <><button className="cart-backdrop" aria-label="关闭购物车" onClick={() => setOpen(false)}/><section className="cart-panel" role="dialog" aria-modal="true" aria-label="演示购物车">
      <header><div><h3>购物车</h3><small>{cart.mode === "demo" ? "网络示例" : "校园菜单"} · 演示点餐</small></div><button className="icon-button cart-close" aria-label="关闭购物车" onClick={() => setOpen(false)}><X size={20}/></button></header>
      <p className="commerce-note">不实际扣款，不通知商家或骑手。每次结算一家店。</p>
      {cart.error && <p role="alert">{cart.error}<button className="text-button" onClick={cart.reload}>重试</button></p>}
      {!count && <div className="commerce-empty">还没选菜，去店家里看看吧。<Link href={`/browse?mode=${cart.mode}`}>浏览店家 →</Link></div>}
      {groups.map(shop => {
                let total = 0;
                const valid = !!shop.location && shop.lines.every(l => { const cents = toCents(shop.items.find(i => i.id === l.id)!.price); if (cents === null)
                    return false; total += cents * l.quantity; return true; });
                return <div className="cart-group" key={shop.id}><Link href={`/stores/${shop.id}?mode=${cart.mode}`}><strong>{shop.name}</strong><small>{shop.canteen}</small></Link>
          {shop.lines.map(l => { const dish = shop.items.find(i => i.id === l.id)!; return <div className="cart-line" key={l.id}><div>{dish.name}<small>{dish.price === null ? "价格待核实" : `¥${dish.price}`}</small></div><Quantity id={l.id} mode={cart.mode} disabled={toCents(dish.price) === null}/></div>; })}
          <div className="cart-group-footer"><span>{valid ? `菜品预估 ¥${yuan(total)}` : "价格或窗口待核实"}</span>{valid && <Link className="primary-button" href={`/checkout?store=${shop.id}&mode=${cart.mode}`} onClick={() => setOpen(false)}>去结算</Link>}</div>
        </div>;
            })}
      {missing.length > 0 && <div className="cart-group"><strong>待核对菜品</strong><p>菜品已移除或菜单尚未加载，不能结算。</p>{missing.map(l => <div className="cart-line" key={l.id}><span>菜品 {l.id.slice(0, 8)} · {l.quantity}份</span><button className="text-button" onClick={() => cart.setQuantity(l.id, cart.mode, 0)}>删除</button></div>)}</div>}
      {!!count && <button className="text-button cart-clear" onClick={() => { if (window.confirm("清空当前数据模式的购物车？"))
            rows.forEach(l => cart.setQuantity(l.id, cart.mode, 0)); }}><Trash2 size={14}/> 清空当前购物车</button>}
    </section></>}
    <button className="cart-launcher" aria-expanded={open} onClick={() => setOpen(v => !v)}><ShoppingBag size={21}/><span>购物车{count > 0 ? ` · ${count}` : ""}</span><small>{cart.mode === "demo" ? "网络示例" : "校园菜单"}</small></button>
  </div>;
}
