import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { getStores } from "../lib/stores";
import { getQuote, createOrder, changeOrder, getOrder, listOrders } from "../lib/orders";
import { pgSql } from "../lib/cloudbase-pg";
loadEnvConfig(process.cwd());
async function main() {
    const user = `order-check-${randomUUID()}`, other = `order-check-${randomUUID()}`;
    let passed = 0;
    try {
        const stores = await getStores("demo"), store = stores.find(s => s.location && s.items.some(i => i.price !== null))!;
        assert.ok(store, "Confirmed demo menu required");
        const dish = store.items.find(i => i.price !== null)!;
        const input = { mode: "demo" as const, storeId: store.id, items: [{ id: dish.id, quantity: 2 }], fulfillment: "delivery" as const, delivery: { building: "演示测试楼", room: "TEST-502" } };
        const quote = await getQuote(input);
        assert.equal(quote.deliveryCents, 200);
        passed++;
        const command = { ...input, quoteId: quote.quoteId, idempotencyKey: randomUUID() };
        const concurrent = await Promise.all(Array.from({ length: 4 }, () => createOrder(user, command)));
        assert.equal(new Set(concurrent.map(o => o.id)).size, 1);
        passed++;
        const id = concurrent[0].id;
        const counts = await pgSql("select count(*)::int count from public.campus_orders where user_id=$1", [user]);
        assert.equal(counts[0].count, 1);
        passed++;
        const lines = await pgSql("select count(*)::int count from public.campus_order_items where order_id=$1::uuid", [id]);
        assert.equal(lines[0].count, 1);
        passed++;
        await assert.rejects(() => getOrder(other, id), (e: unknown) => (e as {
            status: number;
        }).status === 404);
        passed++;
        assert.deepEqual(await listOrders(user, "live"), []);
        passed++;
        const listed = await listOrders(user, "demo");
        assert.equal(listed.length, 1);
        assert.equal("delivery" in listed[0], false);
        passed++;
        const paid = await Promise.all([changeOrder(user, id, "pay"), changeOrder(user, id, "pay")]);
        assert.ok(paid.every(o => o.status === "paid_demo"));
        passed++;
        await assert.rejects(() => changeOrder(user, id, "cancel"), (e: unknown) => (e as {
            status: number;
        }).status === 409);
        passed++;
        const repeated = await createOrder(user, command);
        assert.equal(repeated.id, id);
        assert.equal(repeated.status, "paid_demo");
        passed++;
        const pickup = { ...input, fulfillment: "pickup" as const, delivery: undefined };
        const pickupQuote = await getQuote(pickup);
        assert.equal(pickupQuote.deliveryCents, 0);
        passed++;
        const second = await createOrder(user, { ...pickup, quoteId: pickupQuote.quoteId, idempotencyKey: randomUUID() });
        const race = await Promise.allSettled([changeOrder(user, second.id, "pay"), changeOrder(user, second.id, "cancel")]);
        assert.equal(race.filter(r => r.status === "fulfilled").length, 1);
        passed++;
        const { quoteId, ...bad } = quote;
        bad.items[0].unitCents += 1;
        await assert.rejects(() => pgSql("select public.create_campus_order($1,$2::uuid,$3,$4::jsonb)", [user, randomUUID(), "invalid-transaction-test", JSON.stringify(bad)]));
        assert.equal((await pgSql("select count(*)::int count from public.campus_orders where user_id=$1", [user]))[0].count, 2);
        passed++;
        const permissions = await pgSql("select has_table_privilege('anon','public.campus_orders','SELECT') or has_table_privilege('authenticated','public.campus_orders','SELECT') or has_table_privilege('anon','public.campus_order_items','SELECT') as exposed");
        assert.equal(permissions[0].exposed, false);
        passed++;
        console.log(`Real CloudBase demo-order checks passed: ${passed}. No payments or merchant notifications were sent.`);
    }
    finally {
        await pgSql("delete from public.campus_orders where user_id=$1", [user]);
        console.log("Temporary demo orders and their detail rows cleaned up.");
    }
}
main().catch(() => { console.error("Order check failed; no credentials or address data are printed."); process.exitCode = 1; });
