import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
const mock = vi.hoisted(() => ({ user: vi.fn(), create: vi.fn(), get: vi.fn(), list: vi.fn(), change: vi.fn(), quote: vi.fn() }));
vi.mock("../lib/user-auth", () => ({ requireUser: mock.user }));
vi.mock("../lib/orders", () => ({ createOrder: mock.create, getOrder: mock.get, listOrders: mock.list, changeOrder: mock.change, getQuote: mock.quote }));
import { AppError } from "../lib/errors";
import { POST as create, GET as list } from "../app/api/orders/route";
import { POST as update, GET as detail } from "../app/api/orders/[id]/route";
import { POST as quote } from "../app/api/orders/quote/route";
const id = "10000000-0000-4000-8000-000000000001", context = { params: Promise.resolve({ id }) };
let index = 0;
function request(body: unknown = {}, origin = "https://food.test") {
    return new Request("https://food.test/api/orders", { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "x-forwarded-for": `orders-${index++}` }, body: JSON.stringify(body) });
}
beforeEach(() => { for (const fn of Object.values(mock))
    fn.mockReset(); vi.stubEnv("SITE_URL", "https://food.test"); mock.user.mockResolvedValue({ id: "server-verified-user" }); });
afterEach(() => vi.unstubAllEnvs());
describe("演示订单接口认证", () => {
    it("游客不能建单、查看或支付", async () => {
        mock.user.mockRejectedValue(new AppError(401, "请登录"));
        expect((await create(request())).status).toBe(401);
        expect((await detail(request(), context)).status).toBe(401);
        expect((await update(request({ action: "pay", confirmDemo: true }), context)).status).toBe(401);
        expect(mock.create).not.toHaveBeenCalled();
        expect(mock.change).not.toHaveBeenCalled();
    });
    it("创建使用服务端用户ID，响应禁用缓存", async () => {
        mock.create.mockResolvedValue({ id });
        const r = await create(request({ test: "payload" }));
        expect(r.status).toBe(200);
        expect(mock.create).toHaveBeenCalledWith("server-verified-user", { test: "payload" });
        expect(r.headers.get("cache-control")).toBe("no-store");
    });
    it("详情与订单列表按当前用户查询且模式隔离", async () => {
        mock.get.mockResolvedValue({ id });
        mock.list.mockResolvedValue([]);
        expect((await detail(request(), context)).status).toBe(200);
        await list(new Request("https://food.test/api/orders?mode=demo"));
        expect(mock.get).toHaveBeenCalledWith("server-verified-user", id);
        expect(mock.list).toHaveBeenCalledWith("server-verified-user", "demo");
    });
    it("模拟支付必须明确确认演示，不允许伪造身份", async () => {
        for (const body of [{ action: "pay" }, { action: "pay", confirmDemo: false }, { action: "pay", confirmDemo: true, userId: "victim" }])
            expect((await update(request(body), context)).status).toBe(400);
        expect(mock.change).not.toHaveBeenCalled();
    });
    it("明确确认后才模拟支付，取消也校验归属", async () => {
        mock.change.mockResolvedValue({ id, status: "paid_demo" });
        expect((await update(request({ action: "pay", confirmDemo: true }), context)).status).toBe(200);
        expect(mock.change).toHaveBeenCalledWith("server-verified-user", id, "pay");
        await update(request({ action: "cancel" }), context);
        expect(mock.change).toHaveBeenCalledWith("server-verified-user", id, "cancel");
    });
    it("跨站建单支付或试算均拒绝", async () => {
        expect((await create(request({}, "https://other.test"))).status).toBe(403);
        expect((await update(request({}, "https://other.test"), context)).status).toBe(403);
        expect((await quote(request({}, "https://other.test"))).status).toBe(403);
        expect(mock.create).not.toHaveBeenCalled();
        expect(mock.change).not.toHaveBeenCalled();
        expect(mock.quote).not.toHaveBeenCalled();
    });
});
