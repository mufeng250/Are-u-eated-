import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { pgRead, pgDelete, pgRemove } from "../lib/cloudbase-pg";
import { menuKey } from "../lib/db";
import type { MenuInput } from "../lib/types";
loadEnvConfig(process.cwd());
async function main() {
  const origin =
    process.env.TEST_URL || process.env.SITE_URL || "http://127.0.0.1:3000";
  const batches: string[] = [];
  const keys: string[] = [];
  let cookie = "";
  async function json(path: string, body: unknown) {
    return fetch(origin + path, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }
  try {
    const login = await json("/api/admin/session", {
      password: process.env.ADMIN_PASSWORD,
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie")!.split(";")[0];
    const name = `导入接口验收-${randomUUID()}`;
    const csv = Buffer.from(
      `\ufeff菜名,食堂,窗口,价格,辣度,食材,来源链接,资料日期\n${name},诊断示例,,错误价格,,,,2026-10-26\n`,
    );
    const form = new FormData();
    form.set("dataset", "demo");
    form.set("file", new File([csv], "diagnostic.csv", { type: "text/csv" }));
    const preview = await fetch(origin + "/api/admin/imports/preview", {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie },
      body: form,
    });
    assert.equal(preview.status, 200);
    const draft = await preview.json();
    batches.push(draft.id);
    assert.ok(draft.issues[0].length > 0);
    assert.equal(
      (
        await json("/api/admin/confirm", {
          id: draft.id,
          items: draft.items,
          confirmed: true,
        })
      ).status,
      400,
    );
    console.log(
      "PASS invalid CSV preserved as draft and confirmation rejected",
    );
    const source = await fetch(origin + "/api/admin/source/" + draft.id, {
      headers: { Cookie: cookie },
    });
    assert.equal(source.status, 200);
    assert.ok(Buffer.from(await source.arrayBuffer()).equals(csv));
    assert.equal(
      (await fetch(origin + "/api/admin/source/" + draft.id)).status,
      401,
    );
    console.log("PASS private original CSV roundtrip and admin protection");
    const items: MenuInput[] = draft.items.map((item: MenuInput) => ({
      ...item,
      price: 12,
    }));
    keys.push(menuKey(items[0], "demo"));
    const confirmed = await json("/api/admin/confirm", {
      id: draft.id,
      items,
      confirmed: true,
      duplicates: "skip",
    });
    assert.equal(confirmed.status, 200);
    assert.equal((await confirmed.json()).count, 1);
    assert.equal(
      (
        await json("/api/admin/confirm", {
          id: draft.id,
          items,
          confirmed: true,
        })
      ).status,
      409,
    );
    console.log(
      "PASS corrected preview confirmation and repeated submission rejection",
    );
    if (process.argv.includes("--vision")) {
      const image = await sharp(
        Buffer.from(
          '<svg width="1000" height="320" xmlns="http://www.w3.org/2000/svg"><rect width="1000" height="320" fill="white"/><text x="50" y="90" font-size="48" font-family="Arial" fill="black">DEMO MENU</text><text x="50" y="210" font-size="64" font-family="Arial" fill="black">RICE BOWL     CNY 12.00</text></svg>',
        ),
      )
        .png()
        .toBuffer();
      const photo = new FormData();
      photo.set("dataset", "demo");
      photo.set("canteen", "诊断示例");
      photo.set(
        "photo",
        new File([new Uint8Array(image)], "diagnostic.png", { type: "image/png" }),
      );
      const response = await fetch(origin + "/api/admin/recognize", {
        method: "POST",
        headers: { Origin: origin, Cookie: cookie },
        body: photo,
      });
      assert.equal(response.status, 200);
      const result = await response.json();
      batches.push(result.id);
      assert.ok(
        result.items.length > 0,
        "vision should extract the synthetic demonstration menu",
      );
      assert.ok(result.items.some((x: MenuInput) => x.price === 12));
      const original = await fetch(origin + "/api/admin/source/" + result.id, {
        headers: { Cookie: cookie },
      });
      assert.ok(Buffer.from(await original.arrayBuffer()).equals(image));
      console.log(
        "PASS real vision extraction, private original photo and unconfirmed photo draft",
      );
    }
  } finally {
    for (const id of batches) {
      const record = (
        await pgRead<{ file_id: string }>("menu_imports", { id: `eq.${id}` })
      )[0];
      if (record?.file_id) await pgRemove(record.file_id);
      await pgDelete("menu_imports", id);
    }
    for (const key of keys) await pgDelete("menu_items", key);
    if (cookie)
      await fetch(origin + "/api/admin/session", {
        method: "DELETE",
        headers: { Origin: origin, Cookie: cookie },
      });
  }
}
main()
  .then(() => process.exit(0))
  .catch(() => {
    console.error("Import HTTP acceptance failed; no credentials logged.");
    process.exit(1);
  });
