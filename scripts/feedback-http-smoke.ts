import { loadEnvConfig } from "@next/env";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { pgWrite, pgDelete, pgSql } from "../lib/cloudbase-pg";
import { sampleMenu } from "../lib/sample-menu";
import { menuKey } from "../lib/db";
loadEnvConfig(process.cwd());
async function main() {
  const origin =
    process.env.TEST_URL || process.env.SITE_URL || "http://127.0.0.1:3000";
  const session = JSON.parse(
    await readFile(process.argv[2] || "../work/email-login-test.json", "utf8"),
  );
  const cookie: string = session.cookie;
  const run = randomUUID().slice(0, 6);
  const item = { ...sampleMenu[0], name: `反馈接口验收-${run}` };
  const id = menuKey(item, "demo");
  const label = `验收口味${run}`;
  const tagIds: string[] = [];
  let admin = "";
  const url = `/api/dishes/${id}`;
  const request = (
    path: string,
    method = "GET",
    body?: unknown,
    credential = "",
  ) =>
    fetch(origin + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(credential ? { Cookie: credential } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const update = (body: unknown) =>
    request(url + "/feedback?mode=demo", "PUT", body, cookie);
  try {
    await pgWrite("menu_items", id, { ...item, id, dataset: "demo" });
    const me = await request("/api/auth/session", "GET", undefined, cookie);
    assert.equal(me.status, 200);
    assert.ok((await me.json()).user);
    console.log("PASS real verified email session");
    assert.equal((await request(url + "?mode=demo")).status, 200);
    assert.equal((await request(url + "?mode=live")).status, 404);
    assert.equal((await request(url + "/feedback?mode=demo")).status, 401);
    assert.equal(
      (await request(url + "/feedback?mode=demo", "PUT", { reaction: 1 }))
        .status,
      401,
    );
    console.log("PASS detail dataset isolation and guest write protection");
    assert.equal((await update({ reaction: 1, userId: "forged" })).status, 400);
    for (let i = 0; i < 2; i++) {
      const response = await update({ reaction: 1 });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).feedbackSummary.likes, 1);
    }
    const down = await update({ reaction: -1 });
    const downBody = await down.json();
    assert.equal(downBody.feedbackSummary.likes, 0);
    assert.equal(downBody.feedbackSummary.dislikes, 1);
    await update({ reaction: 0 });
    console.log(
      "PASS authenticated reaction uniqueness, switching and cancellation",
    );
    const submitted = await update({ labels: [label, "有点咸"] });
    assert.equal(submitted.status, 200);
    const draft = await submitted.json();
    const pending = draft.mine.tags.find(
      (x: { label: string }) => x.label === label,
    );
    assert.equal(pending.status, "pending");
    tagIds.push(pending.id);
    assert.ok(!draft.tags.some((x: { label: string }) => x.label === label));
    const login = await request("/api/admin/session", "POST", {
      password: process.env.ADMIN_PASSWORD,
    });
    assert.equal(login.status, 200);
    admin = login.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (
        await request("/api/admin/tags", "POST", {
          id: pending.id,
          action: "approve",
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await request(
          "/api/admin/tags",
          "POST",
          { id: pending.id, action: "approve" },
          admin,
        )
      ).status,
      200,
    );
    const approved = await (await request(url + "?mode=demo")).json();
    assert.equal(
      approved.tags.find((x: { label: string }) => x.label === label)?.count,
      1,
    );
    console.log("PASS pending/private tags and administrator approval");
    const target = approved.tags.find(
      (x: { label: string }) => x.label === "有点咸",
    );
    assert.equal(
      (
        await request(
          "/api/admin/tags",
          "POST",
          { id: pending.id, action: "merge", target: target.id },
          admin,
        )
      ).status,
      200,
    );
    const merged = await (await request(url + "?mode=demo")).json();
    assert.equal(
      merged.tags.find((x: { label: string }) => x.label === "有点咸")?.count,
      1,
    );
    assert.ok(!merged.tags.some((x: { label: string }) => x.label === label));
    const summary = await (
      await request("/api/feedback/summary", "POST", {
        mode: "demo",
        ids: [id],
      })
    ).json();
    assert.equal(summary.summaries[id].topTags[0].label, "有点咸");
    assert.equal(summary.summaries[id].topTags[0].count, 1);
    assert.ok(!JSON.stringify(summary).includes("email"));
    console.log("PASS merged top-three summaries without personal data");
    assert.equal(
      (await update({ labels: ["偏油", "有点咸", "有点辣", "分量少"] })).status,
      400,
    );
    assert.equal((await update({ labels: [] })).status, 200);
    assert.equal(
      (await request("/api/auth/session", "DELETE", undefined, cookie)).status,
      200,
    );
    assert.equal(
      (await request(url + "/feedback?mode=demo", "GET", undefined, cookie))
        .status,
      401,
    );
    console.log(
      "PASS selection limit, clearing and server-side logout revocation",
    );
  } finally {
    await pgDelete("menu_items", id);
    if (tagIds.length)
      await pgSql("delete from public.dish_tags where id=any($1::uuid[])", [
        tagIds,
      ]);
    await request("/api/auth/session", "DELETE", undefined, cookie);
    if (admin) await request("/api/admin/session", "DELETE", undefined, admin);
  }
}
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(
      "Feedback HTTP acceptance failed:",
      error?.code || error?.name || "unknown",
    );
    process.exit(1);
  });
