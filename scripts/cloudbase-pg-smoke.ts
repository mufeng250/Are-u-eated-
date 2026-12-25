import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  saveDraft,
  confirmDraft,
  getMenu,
  getImport,
  menuKey,
} from "../lib/db";
import { pgDelete, pgSql, pgMode } from "../lib/cloudbase-pg";
import type { MenuInput } from "../lib/types";
loadEnvConfig(process.cwd());
async function main() {
  assert.ok(pgMode(), "PostgreSQL environment required");
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const item: MenuInput = {
    name: `连接验收-${ids[0]}`,
    canteen: "诊断用示例",
    location: null,
    price: 12,
    spice: null,
    ingredients: [],
    ingredients_verified: false,
  };
  const key = menuKey(item, "demo");
  const rollbackKey = menuKey(
    { ...item, name: item.name + "-rollback" },
    "demo",
  );
  const draft = (id: string) => ({
    id,
    items: [item],
    dataset: "demo" as const,
    kind: "table" as const,
    file_id: "",
    file_name: "diagnostic.csv",
    mime: "text/csv",
    warning: null,
  });
  try {
    await saveDraft(draft(ids[0]));
    assert.ok(!(await getMenu("demo")).some((x) => x.id === key));
    console.log("PASS unconfirmed draft excluded");
    const concurrent = await Promise.allSettled([
      confirmDraft(ids[0], [item], "skip"),
      confirmDraft(ids[0], [item], "skip"),
    ]);
    assert.equal(concurrent.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter((x) => x.status === "rejected").length, 1);
    assert.equal((await getImport(ids[0]))?.status, "confirmed");
    console.log("PASS atomic confirmation and concurrent duplicate rejection");
    assert.ok((await getMenu("demo")).some((x) => x.id === key));
    assert.ok(!(await getMenu("live")).some((x) => x.id === key));
    console.log("PASS network/campus isolation");
    await saveDraft(draft(ids[1]));
    const skip = await confirmDraft(ids[1], [{ ...item, price: 15 }], "skip");
    assert.equal(skip.skipped, 1);
    assert.equal((await getMenu("demo")).find((x) => x.id === key)?.price, 12);
    console.log("PASS duplicate skip");
    await saveDraft(draft(ids[2]));
    await confirmDraft(ids[2], [{ ...item, price: 15 }], "update");
    assert.equal((await getMenu("demo")).find((x) => x.id === key)?.price, 15);
    console.log("PASS explicit duplicate update");
    await saveDraft(draft(ids[3]));
    const invalid = [
      { id: rollbackKey, data: { ...item, name: item.name + "-rollback" } },
      { id: "z".repeat(64), data: item },
    ];
    await assert.rejects(() =>
      pgSql("select public.confirm_menu_import($1,$2::jsonb,$3)", [
        ids[3],
        JSON.stringify(invalid),
        "update",
      ]),
    );
    assert.ok(!(await getMenu("demo")).some((x) => x.id === rollbackKey));
    assert.equal((await getImport(ids[3]))?.status, "draft");
    console.log("PASS real transaction rollback after partial iteration");
  } finally {
    for (const id of ids) await pgDelete("menu_imports", id);
    await pgDelete("menu_items", key);
    await pgDelete("menu_items", rollbackKey);
  }
}
main()
  .then(() => process.exit(0))
  .catch(() => {
    console.error("PG transaction acceptance failed; no credentials logged.");
    process.exit(1);
  });
