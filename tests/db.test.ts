import { beforeEach, describe, it, expect, vi } from "vitest";
const harness = vi.hoisted(() => ({
  configured: true,
  records: {} as Record<string, Record<string, Record<string, unknown>>>,
  failAt: 0,
  writes: 0,
}));
vi.mock("../lib/cloudbase", () => {
  function collection(name: string) {
    harness.records[name] ??= {};
    const records = () => harness.records[name];
    let filter: Record<string, unknown> = {},
      offset = 0,
      limit = 100;
    const query = {
      where(value: Record<string, unknown>) {
        filter = value;
        return query;
      },
      orderBy() {
        return query;
      },
      skip(value: number) {
        offset = value;
        return query;
      },
      limit(value: number) {
        limit = value;
        return query;
      },
      async get() {
        return {
          data: Object.entries(records())
            .filter(([, row]) =>
              Object.entries(filter).every(
                ([key, value]) => row[key] === value,
              ),
            )
            .slice(offset, offset + limit)
            .map(([id, row]) => ({ ...row, _id: id })),
        };
      },
      doc(id: string) {
        return {
          async get() {
            return {
              data: records()[id] ? [{ ...records()[id], _id: id }] : [],
            };
          },
          async set(value: Record<string, unknown>) {
            harness.writes++;
            if (harness.failAt && harness.writes === harness.failAt)
              throw new Error("simulated transaction failure");
            records()[id] = structuredClone(value);
          },
          async update(value: Record<string, unknown>) {
            records()[id] = { ...records()[id], ...value };
          },
        };
      },
    };
    return query;
  }
  const db = {
    collection,
    async runTransaction(
      callback: (tx: { collection: typeof collection }) => Promise<unknown>,
    ) {
      const backup = structuredClone(harness.records);
      try {
        return await callback({ collection });
      } catch (error) {
        harness.records = backup;
        throw error;
      }
    },
  };
  return {
    cloudConfigured: () => harness.configured,
    getCloud: () => ({ database: () => db }),
    COLLECTIONS: { menus: "menu_items", imports: "menu_imports" },
    cloudError: () => new Error("CloudBase unavailable"),
  };
});
import { confirmDraft, getMenu, menuKey } from "../lib/db";
import { sampleMenu } from "../lib/sample-menu";
beforeEach(() => {
  harness.configured = true;
  harness.records = {
    menu_items: {},
    menu_imports: {
      batch: { id: "batch", status: "draft", dataset: "live", kind: "table" },
    },
  };
  harness.writes = 0;
  harness.failAt = 0;
});
describe("CloudBase 数据适配与事务（模拟SDK）", () => {
  it("只有人工确认后才写公共菜单，重复确认被拒绝", async () => {
    expect(await getMenu()).toEqual([]);
    await confirmDraft("batch", [sampleMenu[0]], "skip");
    expect(await getMenu()).toHaveLength(1);
    await expect(
      confirmDraft("batch", [sampleMenu[0]], "skip"),
    ).rejects.toThrow("已确认");
  });
  it("相同菜品在不同数据集具有不同ID，不会串库", async () => {
    const row = sampleMenu[0];
    harness.records.menu_imports.batch.dataset = "demo";
    await confirmDraft("batch", [row], "skip");
    expect(await getMenu("live")).toHaveLength(0);
    expect(await getMenu("demo")).toHaveLength(1);
    expect(menuKey(row, "live")).not.toBe(menuKey(row, "demo"));
  });
  it("重复项默认跳过，明确更新才改变价格", async () => {
    const row = sampleMenu[0];
    await confirmDraft("batch", [row], "skip");
    harness.records.menu_imports.next = {
      status: "draft",
      dataset: "live",
      kind: "table",
    };
    expect(await confirmDraft("next", [{ ...row, price: 20 }], "skip")).toEqual(
      { ok: true, count: 0, skipped: 1 },
    );
    expect((await getMenu())[0].price).toBe(13);
    harness.records.menu_imports.third = {
      status: "draft",
      dataset: "live",
      kind: "table",
    };
    await confirmDraft("third", [{ ...row, price: 20 }], "update");
    expect((await getMenu())[0].price).toBe(20);
  });
  it("中途写失败回滚整个批次，不留下部分发布", async () => {
    harness.failAt = 2;
    await expect(
      confirmDraft("batch", sampleMenu.slice(0, 3), "skip"),
    ).rejects.toThrow();
    expect(Object.keys(harness.records.menu_items)).toHaveLength(0);
    expect(harness.records.menu_imports.batch.status).toBe("draft");
  });
  it("同一批次重复行拒绝确认", async () => {
    await expect(
      confirmDraft("batch", [sampleMenu[0], sampleMenu[0]], "update"),
    ).rejects.toThrow("重复菜品");
  });
  it("未配置云端时不伪造真实菜单", async () => {
    harness.configured = false;
    expect(await getMenu("live")).toEqual([]);
  });
});
