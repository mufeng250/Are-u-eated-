import { z } from "zod";
import type { MenuItem } from "./types";
import type { FeedbackSummary } from "./feedback-types";
export type Mode = "demo" | "live";
export type Shop = {
    id: string;
    name: string;
    canteen: string;
    location: string | null;
    mode: Mode;
    items: (MenuItem & {
        feedbackSummary?: FeedbackSummary;
    })[];
};
export const modeSchema = z.enum(["demo", "live"]);
export const cartLineSchema = z.object({ id: z.string().min(1).max(100), mode: modeSchema, quantity: z.number().int().min(1).max(99) }).strict();
export type CartLine = z.infer<typeof cartLineSchema>;
export const checkoutSchema = z.object({
    mode: modeSchema, storeId: z.string().regex(/^[a-f0-9]{64}$/),
    items: z.array(z.object({ id: z.string().min(1).max(100), quantity: z.number().int().min(1).max(99) }).strict()).min(1).max(50),
    fulfillment: z.enum(["pickup", "delivery"]),
    delivery: z.object({ building: z.string().trim().min(1).max(60), room: z.string().trim().min(1).max(30) }).strict().optional(),
}).strict().superRefine((x, ctx) => {
    if (x.fulfillment === "delivery" && !x.delivery)
        ctx.addIssue({ code: "custom", message: "请填写楼栋和房间号" });
    if (x.fulfillment === "pickup" && x.delivery)
        ctx.addIssue({ code: "custom", message: "自取不需配送地址" });
    if (new Set(x.items.map(i => i.id)).size !== x.items.length)
        ctx.addIssue({ code: "custom", message: "菜品重复" });
});
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type OrderLine = {
    id: string;
    name: string;
    quantity: number;
    unitCents: number;
    subtotalCents: number;
};
export type Quote = {
    mode: Mode;
    storeId: string;
    storeName: string;
    canteen: string;
    location: string;
    fulfillment: "pickup" | "delivery";
    delivery?: {
        building: string;
        room: string;
    };
    items: OrderLine[];
    subtotalCents: number;
    deliveryCents: number;
    totalCents: number;
    quoteId: string;
};
export type DemoOrder = Omit<Quote, "quoteId"> & {
    id: string;
    status: "pending" | "paid_demo" | "cancelled";
    createdAt: string;
    paidAt?: string;
    cancelledAt?: string;
};
export const orderStatus = { pending: "待演示支付", paid_demo: "演示支付完成", cancelled: "已取消" };
export const yuan = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, "");
export function toCents(value: number | null) {
    if (value === null || !Number.isFinite(value) || value <= 0 || value > 500)
        return null;
    const cents = Math.round(value * 100);
    return Math.abs(value * 100 - cents) < 0.000001 ? cents : null;
}
export function restoreCart(raw: unknown): CartLine[] {
    if (!Array.isArray(raw))
        return [];
    const rows = new Map<string, CartLine>();
    for (const value of raw.slice(0, 200)) {
        const parsed = cartLineSchema.safeParse(value);
        if (!parsed.success)
            continue;
        const row = parsed.data, key = `${row.mode}:${row.id}`;
        rows.set(key, { ...row, quantity: Math.min(99, row.quantity + (rows.get(key)?.quantity || 0)) });
    }
    return [...rows.values()];
}
export function subtractPurchased(cart: CartLine[], mode: Mode, items: Pick<OrderLine, "id" | "quantity">[]) {
    return cart.flatMap(row => {
        const bought = row.mode === mode ? items.find(i => i.id === row.id)?.quantity || 0 : 0;
        const quantity = row.quantity - bought;
        return quantity > 0 ? [{ ...row, quantity }] : [];
    });
}
export function addCartItems(cart: CartLine[], additions: CartLine[]) {
    if (!additions.length) throw new Error("套餐没有可加入的商品。");
    const next = cart.map(row => ({ ...row }));
    for (const input of additions) {
        const row = cartLineSchema.parse(input);
        const existing = next.find(item => item.id === row.id && item.mode === row.mode);
        if (existing) {
            if (existing.quantity + row.quantity > 99) throw new Error("部分商品会超过99份，整套未加入，请先调整购物车。");
            existing.quantity += row.quantity;
        } else next.push(row);
    }
    if (next.length > 200) throw new Error("购物车商品种类超过上限，整套未加入，请先清理。");
    return next;
}
