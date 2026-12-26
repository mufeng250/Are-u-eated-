"use client";
import { BowlLoader, mealScrollBehavior } from "./meal-motion";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Search, Store, MapPin, ShoppingBag, Bike, ReceiptText, Check, X } from "lucide-react";
import FilterDropdown from "./filter-dropdown";
import AppSidebar, { useSidebar, SidebarToggle } from "./app-sidebar";
import { Quantity, useCart, releaseCheckout } from "./cart-provider";
import { userApi } from "./email-login";
import { useViewer } from "./user-provider";
import { toCents, yuan, orderStatus, type Mode, type Shop, type Quote, type DemoOrder, type CheckoutInput } from "@/lib/commerce-types";
export function CommerceFrame({ children, title, active = "browse" }: {
    children: ReactNode;
    title: string;
    active?: "browse" | "orders" | "agent";
}) {
    const sidebar = useSidebar(), router = useRouter();
    return <div className={sidebar.shellClass}><AppSidebar sidebar={sidebar} active={active} onNavigate={tab => router.push(tab === "today" ? "/" : `/classic?restore=1&tab=${tab}`)} onNewMeal={() => router.push('/?new=1')}/><div className="main-shell"><main className="commerce-shell"><header className="commerce-topbar"><div><SidebarToggle sidebar={sidebar}/><span>{title}</span></div><Link href="/">返回今天吃什么 <ArrowLeft size={15}/></Link></header>{children}</main></div></div>;
}
export function DemoNotice() { return <p className="demo-commerce-notice"><span>演示点餐</span> 不实际扣款，不通知商家或骑手。网络历史菜单价格仅供演示。</p>; }
function Failure({ error, retry }: {
    error: string;
    retry: () => void;
}) { return <div className="commerce-empty" role="alert"><p>{error}</p><button className="primary-button" onClick={retry}>重试</button></div>; }
export function BrowsePage({ initialMode, missing = false }: {
    initialMode: Mode;
    missing?: boolean;
}) {
    const cart = useCart(), [mode, setMode] = useState(initialMode), [search, setSearch] = useState(""), [canteen, setCanteen] = useState("");
    useEffect(() => { cart.setMode(mode); }, [mode, cart.setMode]);
    const readyMode = cart.mode === mode;
    const shops = readyMode ? cart.shops : [];
    const filtered = shops.filter(s => (!canteen || s.canteen === canteen) && (!search.trim() || [s.name, s.canteen, s.location || "", ...s.items.map(i => i.name)].some(x => x.toLowerCase().includes(search.trim().toLowerCase()))));
    return <CommerceFrame title="店家总览"><div className="commerce-hero"><h1>店家总览</h1></div><DemoNotice />
    <div className="browse-toolbar"><div className="auth-tabs"><button aria-pressed={mode === 'live'} aria-selected={mode === 'live'} onClick={() => { setMode('live'); setCanteen(''); }}>校园菜单</button><button aria-pressed={mode === 'demo'} aria-selected={mode === 'demo'} onClick={() => { setMode('demo'); setCanteen(''); }}>网络示例</button></div><label className="commerce-search"><Search size={19}/><input aria-label="搜索店家或菜名" placeholder="搜窗口，或搜一道想吃的菜" value={search} onChange={e => setSearch(e.target.value)}/></label><FilterDropdown label="食堂" icon={<MapPin size={16}/>} value={canteen} onChange={setCanteen} options={[{value:"",label:"全部食堂"}, ...[...new Set(shops.map(s=>s.canteen))].map(value=>({value,label:value}))]}/></div>
    {missing && <p className="commerce-note">之前的菜品已不在当前菜单中，请重新选择。</p>}
    {cart.error ? <Failure error={cart.error} retry={cart.reload}/> : cart.loading ? <div className="commerce-empty menu-wait" role="status"><BowlLoader />正在读取菜单…</div> : <><div className="commerce-section-heading"><h2>食堂窗口</h2><span>{filtered.length} 个窗口 · {mode === 'demo' ? '网络历史示例' : '已核实菜单'}</span></div>
      {!shops.length ? <div className="commerce-empty"><Store size={34}/><h3>{mode === 'live' ? '校园菜单还在准备中' : '菜单加载中，或暂未导入'}</h3><p>只展示已提供的食堂与窗口资料。</p><button className="text-button" onClick={() => setMode('demo')}>看看网络示例 →</button><button className="text-button" onClick={cart.reload}>刷新菜单</button></div> : !filtered.length ? <div className="commerce-empty">没有找到匹配的店家或菜品，试试别的关键词。</div> : <div className="store-grid">{filtered.map(shop => <Link className="store-card" href={`/stores/${shop.id}?mode=${mode}`} key={shop.id}><div className="store-cover">{shop.items[0]?.image_url ? <img src={shop.items[0].image_url} alt={`${shop.name}菜品示意图`} decoding="async"/> : <Store size={42}/>}<span>{mode === 'demo' ? '网络示例' : '校园菜单'}</span></div><div className="store-card-content"><h2>{shop.name}</h2><p><MapPin size={15}/>{shop.canteen} · {shop.location || '窗口待补充'}</p><div className="store-dish-chips">{shop.items.filter(i => !search.trim() || i.name.includes(search.trim())).slice(0, 3).map(i => <span key={i.id}>{i.name}</span>)}</div><footer><span>{shop.items.length} 道菜品</span><b>进店选菜 ↗</b></footer></div></Link>)}</div>}</>}
  </CommerceFrame>;
}
export function StorePage({ id, mode, highlight }: {
    id: string;
    mode: Mode;
    highlight: string;
}) {
    const cart = useCart(), [shop, setShop] = useState<Shop | null>(null), [error, setError] = useState(''), [revision, setRevision] = useState(0), [search, setSearch] = useState('');
    useEffect(() => { cart.setMode(mode); }, [mode, cart.setMode]);
    useEffect(() => { let active = true; setShop(null); setError(''); userApi(`/api/stores/${id}?mode=${mode}`).then(d => { if (active)
        setShop(d.store); }).catch(e => { if (active)
        setError(e.message); }); return () => { active = false; }; }, [id, mode, revision]);
    useEffect(() => { if (shop && highlight) {
        const timer = setTimeout(() => document.getElementById(`menu-${highlight}`)?.scrollIntoView({ behavior: mealScrollBehavior(), block: 'center' }), 120);
        return () => clearTimeout(timer);
    } }, [shop, highlight]);
    return <CommerceFrame title="进店选菜"><Link className="commerce-back" href={`/browse?mode=${mode}`}><ArrowLeft size={16}/>所有窗口</Link><DemoNotice />{error ? <Failure error={error} retry={() => setRevision(v => v + 1)}/> : !shop ? <div className="commerce-empty menu-wait" role="status"><BowlLoader />正在读取菜单…</div> : <><div className="store-heading"><div className="store-emblem"><Store size={32}/></div><div><p className="detail-kicker">{mode === 'demo' ? '网络历史示例窗口' : '校园菜单窗口'}</p><h1>{shop.name}</h1><p><MapPin size={16}/>{shop.canteen} · {shop.location || '窗口待补充'}</p></div></div><label className="commerce-search store-search"><Search size={18}/><input aria-label="搜索本店菜品" placeholder="在这家店找一道菜" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <div className="store-menu-layout"><aside className="menu-category"><strong>全部菜品</strong><span>{shop.items.length} 道</span><p>口味反馈来自用户，不代表食材核实信息。</p></aside><div className="store-menu">{shop.items.filter(i => i.name.includes(search.trim())).map(dish => <article id={`menu-${dish.id}`} key={dish.id} className={`store-menu-item ${dish.id === highlight ? 'is-highlighted' : ''}`}><Link className="menu-image" href={`/dishes/${dish.id}?mode=${mode}`}>{dish.image_url ? <img src={dish.image_url} alt={`${dish.name}示意图`} loading="lazy" decoding="async"/> : <ShoppingBag size={28}/>}</Link><div className="menu-item-content"><Link href={`/dishes/${dish.id}?mode=${mode}`}><h3>{dish.name}</h3></Link><small>{dish.image_url ? '示意图 · 非窗口实拍' : '暂无实拍图'} · {dish.portion || '份量待补充'}</small><div className="store-dish-chips">{mode === 'demo' && <span>演示数据</span>}{!dish.ingredients_verified && <span>食材待核实</span>}{dish.feedbackSummary?.topTags.map(t => <span key={t.id}>{t.label} · {t.count}</span>)}{!dish.feedbackSummary?.topTags.length && <span>暂无口味评价</span>}</div><div className="menu-price-row"><strong>{dish.price === null ? '价格待核实' : `¥${dish.price}`}</strong><Quantity id={dish.id} mode={mode} disabled={toCents(dish.price) === null || !shop.location}/></div></div></article>)}{!shop.items.some(i => i.name.includes(search.trim())) && <div className="commerce-empty">没有匹配的菜品。</div>}</div></div></>}
  </CommerceFrame>;
}
function QuoteLines({ quote }: {
    quote: Pick<Quote, 'items' | 'subtotalCents' | 'deliveryCents' | 'totalCents'>;
}) { return <><div className="checkout-lines">{quote.items.map(i => <div key={i.id}><span>{i.name}<small>¥{yuan(i.unitCents)} × {i.quantity}</small></span><strong>¥{yuan(i.subtotalCents)}</strong></div>)}</div><div className="order-totals"><p><span>菜品小计</span><b>¥{yuan(quote.subtotalCents)}</b></p><p><span>演示配送费</span><b>¥{yuan(quote.deliveryCents)}</b></p><p className="grand-total"><span>演示合计</span><b>¥{yuan(quote.totalCents)}</b></p></div></>; }
export function CheckoutPage({ storeId, mode }: {
    storeId: string;
    mode: Mode;
}) {
    const cart = useCart(), { user, ready, openLogin } = useViewer(), router = useRouter();
    const [fulfillment, setFulfillment] = useState<'pickup' | 'delivery'>('pickup'), [building, setBuilding] = useState(''), [room, setRoom] = useState(''), [quote, setQuote] = useState<Quote | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0), [accepted, setAccepted] = useState(''), [notice, setNotice] = useState('');
    const [formOwner, setFormOwner] = useState('');
    const userRef = useRef(user?.id);
    userRef.current = user?.id;
    const lock = useRef(false);
    useEffect(() => {
        setBuilding(''); setRoom(''); setQuote(null); setAccepted(''); setNotice('');
        setFormOwner(user?.id || '');
    }, [user?.id]);
    useEffect(() => { cart.setMode(mode); }, [mode, cart.setMode]);
    const shop = cart.mode === mode ? cart.shops.find(s => s.id === storeId) : undefined;
    const selection = cart.lines.filter(l => l.mode === mode && shop?.items.some(i => i.id === l.id)).map(({ id, quantity }) => ({ id, quantity }));
    const unresolved = cart.lines.filter(l => !cart.loading && l.mode === mode && !cart.shops.some(s => s.items.some(i => i.id === l.id)));
    const signature = JSON.stringify({ mode, storeId, items: selection, fulfillment, ...(fulfillment === 'delivery' ? { delivery: { building: building.trim(), room: room.trim() } } : {}) });
    useEffect(() => {
        let active = true;
        setQuote(null);
        setAccepted('');
        setError('');
        if (!selection.length || (fulfillment === 'delivery' && (!building.trim() || !room.trim())))
            return;
        const timer = setTimeout(() => { userApi('/api/orders/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: signature }).then(d => { if (active)
            setQuote(d.quote); }).catch(e => { if (active)
            setError(e.message); }); }, 250);
        return () => { active = false; clearTimeout(timer); };
    }, [signature, revision]);
    async function submit() {
        if (!user) {
            openLogin();
            return;
        }
        if (!quote || accepted !== quote.quoteId || lock.current || unresolved.length)
            return;
        lock.current = true;
        setBusy(true);
        setError('');
        const submittingUser = user.id;
        try {
            const key = `campus-bites:checkout:${user.id}:${mode}:${storeId}`;
            let saved: {
                quoteId: string;
                key: string;
            } | null = null;
            try {
                saved = JSON.parse(sessionStorage.getItem(key) || 'null');
            }
            catch { }
            if (!saved || saved.quoteId !== quote.quoteId) {
                saved = { quoteId: quote.quoteId, key: crypto.randomUUID() };
                sessionStorage.setItem(key, JSON.stringify(saved));
            }
            const data = await userApi('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...JSON.parse(signature), quoteId: quote.quoteId, idempotencyKey: saved.key }) });
            if (userRef.current !== submittingUser) return;
            sessionStorage.setItem(key, JSON.stringify({...saved, orderId:data.order.id})); cart.registerOrder(data.order.id);
            router.push(`/orders/${data.order.id}`);
        }
        catch (e) {
            setNotice(e instanceof Error ? e.message : '订单提交失败，请重试。');
            setAccepted('');
            cart.reload();
            setRevision(v => v + 1);
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    }
    return <CommerceFrame title="确认这一餐"><Link className="commerce-back" href={`/stores/${storeId}?mode=${mode}`}><ArrowLeft size={16}/>返回店家修改菜品</Link><h1>确认这一餐</h1><DemoNotice />{notice && <p className="error-banner" role="alert">{notice} 请重新核对下方最新金额。</p>}{cart.error && <Failure error={cart.error} retry={cart.reload}/>}{!ready ? <p>正在读取账号…</p> : !user ? <div className="commerce-empty"><p>购物车已经保留，登录后继续结算。</p><button className="primary-button" onClick={openLogin}>登录继续</button></div> : formOwner !== user.id ? <p>正在准备结算…</p> : cart.loading ? <p className="commerce-empty" role="status">正在读取最新菜单…</p> : !shop || !selection.length || unresolved.length ? <div className="commerce-empty">当前店家购物车为空、菜单加载中，或购物车包含无法核对的菜品。{unresolved.map(l => <button className="text-button" key={l.id} onClick={() => cart.setQuantity(l.id, mode, 0)}>移除待核对菜品 {l.id.slice(0, 8)}</button>)}<Link href={`/browse?mode=${mode}`}>返回总览</Link></div> : <div className="checkout-grid"><section className="commerce-box"><h2>如何享用这一餐</h2><div className="fulfillment-options"><button disabled={busy} aria-pressed={fulfillment === 'pickup'} onClick={() => setFulfillment('pickup')}><Store size={21}/><strong>到店自取</strong><small>配送费 ¥0</small></button><button disabled={busy} aria-pressed={fulfillment === 'delivery'} onClick={() => setFulfillment('delivery')}><Bike size={21}/><strong>配送到楼栋</strong><small>演示配送费 ¥2</small></button></div>{fulfillment === 'pickup' ? <p className="pickup-address"><MapPin size={18}/>{shop.canteen} · {shop.location || '窗口待补充'}</p> : <div><p className="commerce-note">仅演示配送，不联系商家或骑手；不用填写姓名和电话。</p><label className="detail-field">楼栋<input disabled={busy} value={building} maxLength={60} placeholder="例如：学生公寓3号楼" onChange={e => setBuilding(e.target.value)}/></label><label className="detail-field">房间号<input disabled={busy} value={room} maxLength={30} placeholder="例如：502" onChange={e => setRoom(e.target.value)}/></label></div>}</section><section className="commerce-box"><h2>{shop.name}</h2>{quote ? <><QuoteLines quote={quote}/><label className="quote-consent"><input type="checkbox" disabled={busy} checked={accepted === quote.quoteId} onChange={e => setAccepted(e.target.checked ? quote.quoteId : '')}/>我已核对最新菜品与金额，确认这是演示订单。</label><button className="primary-button checkout-submit" disabled={busy || accepted !== quote.quoteId} onClick={() => void submit()}>{busy ? '正在创建订单…' : '提交订单，去演示支付'}</button></> : <p role="status">{fulfillment === 'delivery' && (!building.trim() || !room.trim()) ? '填写楼栋和房间号后核算金额。' : '正在核对最新菜单和价格…'}</p>}{error && <div role="alert"><p className="error-banner">{error}</p><button className="text-button" onClick={() => setRevision(v => v + 1)}>重新核对金额</button></div>}</section></div>}</CommerceFrame>;
}
export function OrdersPage({ id, initialMode = 'live' }: {
    id?: string;
    initialMode?: Mode;
}) {
    const { user, ready, openLogin } = useViewer(), cart = useCart(), [mode, setMode] = useState(initialMode), [orders, setOrders] = useState<DemoOrder[]>([]), [order, setOrder] = useState<DemoOrder | null>(null), [owner, setOwner] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [revision, setRevision] = useState(0), [confirm, setConfirm] = useState(false);
    const lock = useRef(false), userRef = useRef(user?.id);
    userRef.current = user?.id;
    const [justPaid, setJustPaid] = useState<string | null>(null);
    useEffect(() => { if (!id)
        cart.setMode(mode); }, [mode, id, cart.setMode]);
    useEffect(() => {
        let active = true;
        setJustPaid(null);
        setOrders([]);
        setOrder(null);
        setOwner('');
        setError('');
        setConfirm(false);
        if (!user)
            return;
        setLoading(true);
        const uid = user.id;
        userApi(id ? `/api/orders/${id}` : `/api/orders?mode=${mode}`).then(d => { if (active) {
            setOwner(uid);
            if (id) {
                setOrder(d.order); releaseCheckout(d.order, uid);
                cart.setMode(d.order.mode);
                if (d.order.status === 'paid_demo')
                    cart.consume(d.order);
            }
            else
                setOrders(d.orders);
        } }).catch(e => { if (active)
            setError(e.message); }).finally(() => { if (active)
            setLoading(false); });
        return () => { active = false; };
    }, [id, mode, user?.id, revision]);
    async function action(action: 'pay' | 'cancel') {
        if (!order || lock.current)
            return;
        lock.current = true;
        setBusy(true);
        setError('');
        const uid = user?.id;
        try {
            const data = await userApi(`/api/orders/${order.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'pay' ? { action, confirmDemo: true } : { action }) });
            if (userRef.current !== uid)
                return;
            setOrder(data.order); if(uid) releaseCheckout(data.order, uid);
            setConfirm(false);
            if (action === 'pay' && data.order.status === 'paid_demo') {
                setJustPaid(data.order.id);
                cart.consume(data.order);
            }
        }
        catch (e) {
            if (userRef.current === uid)
                setError(e instanceof Error ? e.message : '操作失败，请重试。');
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    }
    return <CommerceFrame title={id ? '演示订单详情' : '我的订单'} active="orders"><div className="commerce-hero"><h1>{id ? '订单详情' : '我的演示订单'}</h1></div><DemoNotice />{!ready ? <p>正在读取账号…</p> : !user ? <div className="commerce-empty"><ReceiptText size={35}/><p>登录后查看属于你的订单。</p><button className="primary-button" onClick={openLogin}>登录查看</button></div> : <>{!id && <div className="auth-tabs order-mode-tabs"><button aria-selected={mode === 'live'} onClick={() => setMode('live')}>校园菜单订单</button><button aria-selected={mode === 'demo'} onClick={() => setMode('demo')}>网络示例订单</button></div>}{error && <Failure error={error} retry={() => setRevision(v => v + 1)}/>}<div aria-live="polite">{loading ? <p className="commerce-empty">正在读取订单…</p> : owner !== user.id ? null : id && order ? <><Link className="commerce-back" href={`/orders?mode=${order.mode}`}><ArrowLeft size={16}/>订单列表</Link><section className="commerce-box order-detail"><div className={`order-state ${order.status}`}>{order.status === "paid_demo" ? <Check className={justPaid === order.id ? "paid-check" : ""} size={26}/> : <ReceiptText size={26}/>}<h2>{orderStatus[order.status]}</h2></div><p>{order.status === 'paid_demo' ? '演示支付完成，未扣款，未通知商家或骑手。' : order.status === 'cancelled' ? '订单已取消，未发生扣款。' : '订单仅供演示，请继续模拟支付或取消。'}</p><small>订单号 {order.id}<br />{new Date(order.createdAt).toLocaleString('zh-CN')}</small><h3>{order.storeName}</h3><p>{order.canteen} · {order.location}</p><QuoteLines quote={order}/><p>取餐方式：{order.fulfillment === 'pickup' ? '到店自取' : '演示配送'}</p>{order.delivery && <p>配送位置：{order.delivery.building} · {order.delivery.room}</p>}{order.status === 'pending' && <div className="order-actions"><button disabled={busy} className="primary-button" onClick={() => setConfirm(true)}>模拟支付</button><button disabled={busy} className="text-button" onClick={() => { if (window.confirm('取消这笔未支付的演示订单？'))
        void action('cancel'); }}>取消订单</button></div>}</section></> : !id ? orders.length ? <div className="order-list">{orders.map(o => <Link className="commerce-box order-list-item" href={`/orders/${o.id}`} key={o.id}><div><h3>{o.storeName}</h3><small>{new Date(o.createdAt).toLocaleString('zh-CN')} · {o.fulfillment === 'pickup' ? '自取' : '配送'}</small></div><div><strong>¥{yuan(o.totalCents)}</strong><span>{orderStatus[o.status]}</span></div></Link>)}</div> : !error ? <div className="commerce-empty"><ReceiptText size={36}/><h3>还没有演示订单</h3><Link href={`/browse?mode=${mode}`}>浏览店家 →</Link></div> : null : null}</div></>}
    {confirm && order && user && owner === user.id && <div className="payment-overlay"><section className="payment-dialog" role="dialog" aria-modal="true" aria-labelledby="demo-payment-title"><button className="icon-button dialog-close" disabled={busy} onClick={() => setConfirm(false)} aria-label="关闭模拟支付"><X size={20}/></button><div className="detail-mark"><ReceiptText size={26}/></div><h2 id="demo-payment-title">确认模拟支付？</h2><p>演示金额 <strong>¥{yuan(order.totalCents)}</strong></p><p>不会实际扣款，不会通知商家或骑手。</p><button className="primary-button" disabled={busy} onClick={() => void action('pay')}>{busy ? '正在确认…' : '确认，不实际扣款'}</button><button className="text-button" disabled={busy} onClick={() => setConfirm(false)}>暂不支付</button></section></div>}
  </CommerceFrame>;
}
