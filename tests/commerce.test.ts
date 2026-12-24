import { describe, it, expect, vi, beforeEach } from "vitest";
const harness = vi.hoisted(() => ({ sql: vi.fn(), stores: vi.fn() }));
vi.mock("../lib/cloudbase-pg", () => ({ pgSql: harness.sql, pgMode: () => true }));
vi.mock("../lib/db", () => ({ getMenu: vi.fn(), dbConfigured: () => true }));
import { groupStores, storeId } from "../lib/stores";
import { checkoutSchema, restoreCart, subtractPurchased, toCents } from "../lib/commerce-types";
import { quoteFromStores, parseCreateOrder, getOrder, changeOrder, listOrders } from "../lib/orders";
import type { MenuItem } from "../lib/types";
const dish = (id: string, price: number | null = 12): MenuItem => ({ id, name: "鸡肉饭", price, canteen: "一食堂", location: "二楼 · 鸡肉饭窗口", spice: null, ingredients: [], ingredients_verified: false, source_id: "source", verified_at: "2026-10-27", source_label: "示例", dataset: "demo" });
const shops = () => groupStores([dish("a"), dish("b", 9.9)], "demo");
const input = () => checkoutSchema.parse({ mode: "demo", storeId: shops()[0].id, items: [{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }], fulfillment: "pickup" });
beforeEach(() => { harness.sql.mockReset(); });
describe("店家分组及购物车", () => {
    it("店家ID含模式、食堂和窗口，名称规范化且不改菜品ID", () => {
        expect(storeId(dish("a"), "demo")).not.toBe(storeId(dish("a"), "live"));
        expect(storeId({ ...dish("a"), canteen: " 一食堂 " }, "demo")).toBe(storeId(dish("a"), "demo"));
        expect(shops()).toHaveLength(1);
        expect(shops()[0].items.map(i => i.id)).toEqual(["a", "b"]);
        expect(groupStores([dish("a"), { ...dish("b"), location: "三楼" }], "demo")).toHaveLength(2);
    });
    it("缺窗口仍可浏览，显示待补充", () => { expect(groupStores([{ ...dish("a"), location: null }], "demo")[0].name).toBe("窗口待补充"); });
    it("恢复时拒绝坏数据，并隔离示例校园，合并重复数量", () => {
        expect(restoreCart([{ id: "a", mode: "demo", quantity: 2 }, { id: "a", mode: "demo", quantity: 3 }, { id: "a", mode: "live", quantity: 1 }, { id: "a", mode: "demo", quantity: -1 }, { id: "a", mode: "demo", quantity: 1, userId: "forged" }])).toEqual([{ id: "a", mode: "demo", quantity: 5 }, { id: "a", mode: "live", quantity: 1 }]);
    });
    it("支付只扣除本次数量，保留其他店与数据模式", () => {
        expect(subtractPurchased([{ id: "a", mode: "demo", quantity: 3 }, { id: "b", mode: "demo", quantity: 2 }, { id: "a", mode: "live", quantity: 1 }], "demo", [{ id: "a", quantity: 2 }])).toEqual([{ id: "a", mode: "demo", quantity: 1 }, { id: "b", mode: "demo", quantity: 2 }, { id: "a", mode: "live", quantity: 1 }]);
    });
});
describe("服务端结算", () => {
    it("整数分计价，自取配送费0，配送费200", () => {
        const quote = quoteFromStores(input(), shops());
        expect(quote.totalCents).toBe(3390);
        expect(quote.deliveryCents).toBe(0);
        const delivery = quoteFromStores({ ...input(), fulfillment: "delivery", delivery: { building: "3号楼", room: "502" } }, shops());
        expect(delivery.totalCents).toBe(3590);
        expect(delivery.deliveryCents).toBe(200);
        expect(toCents(9.9)).toBe(990);
        expect(toCents(9.999)).toBeNull();
        expect(toCents(null)).toBeNull();
    });
    it("价格变化改变确认指纹，排序不影响相同订单", () => {
        const one = quoteFromStores(input(), shops());
        const changed = shops();
        changed[0].items[0].price = 13;
        expect(quoteFromStores(input(), changed).quoteId).not.toBe(one.quoteId);
        expect(quoteFromStores({ ...input(), items: [...input().items].reverse() }, shops()).quoteId).toBe(one.quoteId);
    });
    it.each([null, 0, NaN, 9.999])("未知或非法价格%s禁止提交", price => { const s = shops(); s[0].items[0].price = price; expect(() => quoteFromStores(input(), s)).toThrow("价格待核实"); });
    it("删除菜品、跨店、缺窗口及错误模式均不能结算", () => {
        expect(() => quoteFromStores({ ...input(), items: [{ id: "missing", quantity: 1 }] }, shops())).toThrow("已移除");
        expect(() => quoteFromStores({ ...input(), mode: "live" }, shops())).toThrow("店家资料");
        const s = shops();
        s[0].location = null;
        expect(() => quoteFromStores(input(), s)).toThrow("窗口待补充");
    });
    it.each([0, -1, 100, 1.5])("非法数量%s拒绝", quantity => expect(checkoutSchema.safeParse({ ...input(), items: [{ id: "a", quantity }] }).success).toBe(false));
    it("配送需要楼栋房间，自取不保存地址，重复行被拒绝", () => {
        expect(checkoutSchema.safeParse({ ...input(), fulfillment: "delivery" }).success).toBe(false);
        expect(checkoutSchema.safeParse({ ...input(), delivery: { building: "3号楼", room: "502" } }).success).toBe(false);
        expect(checkoutSchema.safeParse({ ...input(), items: [{ id: "a", quantity: 1 }, { id: "a", quantity: 1 }] }).success).toBe(false);
    });
    it("拒绝伪造身份、金额或完整地址，创建必须携带确认指纹与幂等键", () => {
        const command = { ...input(), quoteId: "a".repeat(64), idempotencyKey: "10000000-0000-4000-8000-000000000001" };
        expect(parseCreateOrder(command).input).toEqual(input());
        for (const extra of [{ userId: "victim" }, { totalCents: 1 }, { address: "完整地址" }])
            expect(() => parseCreateOrder({ ...command, ...extra })).toThrow();
        expect(() => parseCreateOrder(input())).toThrow();
    });
});
describe("订单归属和状态", () => {
    it("订单查询始终约束服务端用户ID，不存在返回404", async () => {
        harness.sql.mockResolvedValue([]);
        await expect(getOrder("user-a", "10000000-0000-4000-8000-000000000001")).rejects.toMatchObject({ status: 404 });
        expect(harness.sql.mock.calls[0][1]).toEqual(["10000000-0000-4000-8000-000000000001", "user-a"]);
    });
    it("列表按模式查询且SQL移除配送资料", async () => {
        harness.sql.mockResolvedValue([]);
        await listOrders("user-a", "demo");
        expect(harness.sql.mock.calls[0][0]).toContain("data-'delivery'");
        expect(harness.sql.mock.calls[0][1]).toEqual(["user-a", "demo"]);
    });
    it("已支付订单重复支付幂等，不能取消", async () => {
        harness.sql.mockImplementation(async (sql: string) => sql.startsWith("select id,status") ? [{ id: "id", status: "paid_demo", data: {}, created_at: "now" }] : []);
        expect((await changeOrder("user-a", "10000000-0000-4000-8000-000000000001", "pay")).status).toBe("paid_demo");
        await expect(changeOrder("user-a", "10000000-0000-4000-8000-000000000001", "cancel")).rejects.toMatchObject({ status: 409 });
        expect(harness.sql.mock.calls[0][0]).toContain("status='pending'");
    });
});
