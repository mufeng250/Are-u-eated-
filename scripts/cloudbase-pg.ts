import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import {
  pgSql,
  pgRead,
  pgWrite,
  pgDelete,
  pgStorage,
  PG_BUCKET,
  pgUpload,
  pgDownload,
  pgRemove,
  pgBase,
} from "../lib/cloudbase-pg";
import { sampleMenu } from "../lib/sample-menu";
import { menuKey } from "../lib/db";
export async function runPgSetup(action: string) {
  if (action === "init") {
    const migration = await readFile("cloudbase/postgres.sql", "utf8");
    for (const statement of migration.split("-- statement-break")) {
      if (statement.trim()) await pgSql(statement);
    }
    const feedbackMigration = await readFile("cloudbase/feedback.sql", "utf8");
    for (const statement of feedbackMigration.split("-- statement-break"))
      if (statement.trim()) await pgSql(statement);
    for(const name of ["orders","meals","personalization","ai-settings"]){const sql=await readFile(`cloudbase/${name}.sql`,"utf8");for(const statement of sql.split("-- statement-break"))if(statement.trim())await pgSql(statement);}
    const bucket = await pgStorage().getBucket(PG_BUCKET);
    if (bucket.error) {
      const created = await pgStorage().createBucket(PG_BUCKET, {
        public: false,
        fileSizeLimit: 4 * 1024 * 1024,
      });
      if (created.error) throw created.error;
    } else if (bucket.data?.public)
      throw new Error("MENU_SOURCE_BUCKET_MUST_BE_PRIVATE");
    console.log(
      "CloudBase PostgreSQL tables, indexes, restricted grants, transaction function and private bucket ready.",
    );
  } else if (action === "seed") {
    const sourceId = "00000000-0000-4000-8000-000000002022";
    const rows = sampleMenu.map(row => {
      const id = menuKey(row, "demo");
      return { id, data: { ...row, id, source_id: sourceId } };
    });
    // One atomic, insert-only statement: existing dishes, IDs and feedback stay intact.
    const inserted = await pgSql(
      "insert into public.menu_items(id,data) select x->>'id',x->'data' from jsonb_array_elements($1::jsonb) x on conflict(id) do nothing returning id",
      [JSON.stringify(rows)],
    );
    const count = inserted.length;
    await pgWrite("menu_imports", sourceId, {
      id: sourceId,
      dataset: "demo",
      kind: "seed",
      status: "confirmed",
      items: sampleMenu,
      file_id: "",
      file_name: "公开价目表",
      mime: "text/html",
      warning: "历史资料，仅作演示。",
      created_at: new Date().toISOString(),
    });
    console.log(
      `Network historical sample ready: added ${count}; campus data was not modified.`,
    );
  } else if (action === "check") {
    const id = randomUUID();
    let file = "";
    try {
      await pgWrite("menu_imports", id, {
        id,
        status: "diagnostic",
        created_at: new Date().toISOString(),
      });
      assert.equal(
        (await pgRead("menu_imports", { id: `eq.${id}` })).length,
        1,
      );
      await pgRead("menu_items", { limit: "1" });
      file = await pgUpload(
        Buffer.from("campus-bites check"),
        "check.txt",
        "text/plain",
      );
      assert.equal((await pgDownload(file)).toString(), "campus-bites check");
      // Direct unauthenticated access to an actually existing source file must fail.
      const key = file.slice(`pg://${PG_BUCKET}/`.length);
      const anonymous = await fetch(
        `${pgBase()}/v1/storages/object/${PG_BUCKET}/${key}`,
        { signal: AbortSignal.timeout(15000) },
      );
      assert.ok(
        [401, 403, 404].includes(anonymous.status),
        "private source must reject anonymous access",
      );
      const grants = await pgSql(
        "select grantee,table_name,privilege_type from information_schema.role_table_grants where table_schema='public' and table_name in ('menu_items','menu_imports') and grantee in ('anon','authenticated','PUBLIC')",
      );
      assert.deepEqual(grants, []);
      console.log(
        "PASS PostgreSQL read/write, private upload/download, anonymous denial and restricted table grants.",
      );
    } finally {
      await pgDelete("menu_imports", id);
      if (file) await pgRemove(file);
    }
  } else throw new Error("Use init, seed or check.");
}
