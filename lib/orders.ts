import { createHash } from "node:crypto";
import { z } from "zod";
import { checkoutSchema, toCents, type CheckoutInput, type DemoOrder, type Mode, type Quote, type Shop } from "./commerce-types";
import { getStores } from "./stores";
import { pgSql, pgMode } from "./cloudbase-pg";
import { AppError } from "./errors";
export function quoteFromStores(input: CheckoutInput, stores: Shop[]): Quote {
    const shop = stores.find(s => s.id === input.storeId && s.mode === input.mode);
    if (!shop)
        throw new AppError(409, "店家资料已变化，请重新选菜。");
    if (!shop.location?.trim())
        throw new AppError(409, "窗口待补充，暂时不能结算。");
    const items = input.items.map(row => {
        const dish = shop.items.find(i => i.id === row.id);
        if (!dish)
            throw new AppError(409, "部分菜品已移除或不属于本店，请重新确认购物车。");
        const unitCents = toCents(dish.price);
        if (unitCents === null)
            throw new AppError(409, `${dish.name}价格待核实，暂时不能结算。`);
        return { id: dish.id, name: dish.name, quantity: row.quantity, unitCents, subtotalCents: unitCents * row.quantity };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const subtotalCents = items.reduce((sum, i) => sum + i.subtotalCents, 0), deliveryCents = input.fulfillment === "delivery" ? 200 : 0;
    const quote = { mode: input.mode, storeId: shop.id, storeName: shop.name, canteen: shop.canteen, location: shop.location, fulfillment: input.fulfillment, ...(input.fulfillment === "delivery" ? { delivery: input.delivery } : {}), items, subtotalCents, deliveryCents, totalCents: subtotalCents + deliveryCents };
    return { ...quote, quoteId: createHash("sha256").update(JSON.stringify(quote)).digest("hex") };
}
export async function getQuote(value: unknown) {
    const input = checkoutSchema.parse(value);
    return quoteFromStores(input, await getStores(input.mode));
}
function requireOrders() { if (!pgMode())
    throw new AppError(503, "订单服务需要 CloudBase PostgreSQL，请先完成订单初始化。"); }
function orderError(error: unknown): never {
    if (error instanceof AppError)
        throw error;
    const message = String((error as Error)?.message || "");
    if (/MENU_CHANGED|PRICE_CHANGED/.test(message))
        throw new AppError(409, "菜单或价格已变化，请刷新结算金额后重新确认。");
    if (/IDEMPOTENCY_CONFLICT/.test(message))
        throw new AppError(409, "这次结算内容已变化，请重新发起结算。");
    throw new AppError(503, "订单服务暂不可用，请检查订单迁移是否完成后重试。");
}
// Parse the command separately so checkout's strict schema rejects forged identity/amount fields.
export function parseCreateOrder(raw: unknown) {
    const command = z.object({ quoteId: z.string().regex(/^[a-f0-9]{64}$/), idempotencyKey: z.string().uuid() }).passthrough().parse(raw);
    const { quoteId, idempotencyKey, ...rest } = command;
    return { input: checkoutSchema.parse(rest), quoteId, idempotencyKey };
}
export async function createOrder(userId: string, raw: unknown): Promise<DemoOrder> {
    requireOrders();
    const command = parseCreateOrder(raw);
    const requestHash = createHash("sha256").update(JSON.stringify({ input: command.input, quoteId: command.quoteId })).digest("hex");
    try {
        // Retries return the original snapshot even if the menu subsequently changes.
        const existing = await pgSql("select id,request_hash from public.campus_orders where user_id=$1 and idempotency_key=$2::uuid", [userId, command.idempotencyKey]);
        if (existing.length) {
            if (existing[0].request_hash !== requestHash)
                throw new AppError(409, "这次结算内容已变化，请重新发起结算。");
            return getOrder(userId, existing[0].id);
        }
        const quote = await getQuote(command.input);
        if (quote.quoteId !== command.quoteId)
            throw new AppError(409, "价格或菜单已变化，请重新核对金额并确认。");
        const { quoteId, ...snapshot } = quote;
        const rows = await pgSql("select public.create_campus_order($1,$2::uuid,$3,$4::jsonb) as id", [userId, command.idempotencyKey, requestHash, JSON.stringify(snapshot)]);
        return getOrder(userId, rows[0].id);
    }
    catch (e) {
        return orderError(e);
    }
}
export async function getOrder(userId: string, id: string): Promise<DemoOrder> {
    requireOrders();
    try {
        const rows = await pgSql("select id,status,created_at,paid_at,cancelled_at,data from public.campus_orders where id=$1::uuid and user_id=$2", [id, userId]);
        if (!rows.length)
            throw new AppError(404, "订单不存在或不属于当前账号。");
        const row = rows[0];
        const lines = await pgSql("select data from public.campus_order_items where order_id=$1::uuid order by dish_id", [id]);
        return { ...row.data, id: row.id, status: row.status, createdAt: row.created_at, ...(row.paid_at ? { paidAt: row.paid_at } : {}), ...(row.cancelled_at ? { cancelledAt: row.cancelled_at } : {}), items: lines.map((l: {
                data: unknown;
            }) => l.data) } as DemoOrder;
    }
    catch (e) {
        return orderError(e);
    }
}
export async function listOrders(userId: string, mode: Mode) {
    requireOrders();
    try {
        const rows = await pgSql("select id,status,created_at,data-'delivery' as data from public.campus_orders where user_id=$1 and mode=$2 order by created_at desc limit 100", [userId, mode]);
        return rows.map((r: {
            id: string;
            status: DemoOrder["status"];
            created_at: string;
            data: Record<string, unknown>;
        }) => ({ ...r.data, id: r.id, status: r.status, createdAt: r.created_at }));
    }
    catch (e) {
        return orderError(e);
    }
}
export async function changeOrder(userId: string, id: string, action: "pay" | "cancel") {
    requireOrders();
    const status = action === "pay" ? "paid_demo" : "cancelled";
    try {
        const rows = await pgSql(`update public.campus_orders set status=$3,${action === "pay" ? "paid_at" : "cancelled_at"}=now() where id=$1::uuid and user_id=$2 and status='pending' returning id`, [id, userId, status]);
        const order = await getOrder(userId, id);
        if (!rows.length && order.status !== status)
            throw new AppError(409, "订单状态已变化，请刷新后重试。");
        return order;
    }
    catch (e) {
        return orderError(e);
    }
}
