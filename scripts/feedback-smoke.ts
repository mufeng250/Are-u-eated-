import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pgSql, pgWrite, pgDelete } from "../lib/cloudbase-pg";
import { sampleMenu } from "../lib/sample-menu";
import { menuKey } from "../lib/db";
import {
  saveFeedback,
  feedbackSummaries,
  ownFeedback,
  listReviewTags,
  reviewTag,
  tagStatistics,
} from "../lib/feedback";
loadEnvConfig(process.cwd());
async function main() {
  const run = randomUUID().slice(0, 8),
    users = [`diagnostic-${run}-a`, `diagnostic-${run}-b`],
    name = `反馈验收-${run}`;
  const dish = { ...sampleMenu[0], name };
  const id = menuKey(dish, "demo");
  const label = `验收口味${run.slice(0, 4)}`,
    second = `验收口感${run.slice(0, 4)}`;
  let stage = "create";
  try {
    await pgWrite("menu_items", id, { ...dish, id, dataset: "demo" });
    stage = "reactions";
    await Promise.all([
      saveFeedback(id, users[0], { reaction: 1 }),
      saveFeedback(id, users[0], { reaction: 1 }),
    ]);
    assert.equal((await feedbackSummaries([id]))[id].likes, 1);
    await saveFeedback(id, users[0], { reaction: -1 });
    assert.equal((await feedbackSummaries([id]))[id].likes, 0);
    assert.equal((await feedbackSummaries([id]))[id].dislikes, 1);
    await saveFeedback(id, users[0], { reaction: 0 });
    assert.equal((await feedbackSummaries([id]))[id].dislikes, 0);
    console.log(
      "PASS concurrent reaction deduplication, switching and cancellation",
    );
    stage = "pending";
    await saveFeedback(id, users[0], { labels: [label, "有点咸"] });
    assert.ok(!(await tagStatistics(id)).some((x) => x.label === label));
    assert.ok(
      (await ownFeedback(id, users[0])).tags.some(
        (x) => x.label === label && x.status === "pending",
      ),
    );
    console.log("PASS pending labels private to submitter");
    const tags = await listReviewTags();
    const pending = tags.find((x: { label: string }) => x.label === label);
    await reviewTag(pending.id, "approve");
    assert.equal(
      (await tagStatistics(id)).find((x) => x.label === label)?.count,
      1,
    );
    console.log("PASS approved label becomes public");
    stage = "merge";
    await saveFeedback(id, users[1], { labels: [label, "有点咸"] });
    const target = (await listReviewTags()).find(
      (x: { label: string }) => x.label === "有点咸",
    );
    await reviewTag(pending.id, "merge", target.id);
    assert.equal(
      (await tagStatistics(id)).find((x) => x.label === "有点咸")?.count,
      2,
    );
    assert.equal(
      (await ownFeedback(id, users[0])).tags.filter((x) => x.label === "有点咸")
        .length,
      1,
    );
    console.log(
      "PASS merged aliases count distinct users and deduplicate own selections",
    );
    stage = "reject";
    await saveFeedback(id, users[0], { labels: [second] });
    const rejected = (await listReviewTags()).find(
      (x: { label: string }) => x.label === second,
    );
    await reviewTag(rejected.id, "reject");
    await assert.rejects(() =>
      saveFeedback(id, users[0], { labels: [second] }),
    );
    assert.ok(!(await tagStatistics(id)).some((x) => x.label === second));
    console.log("PASS rejected labels excluded and repeat submission blocked");
    stage = "limit";
    await assert.rejects(() =>
      saveFeedback(id, users[0], {
        labels: ["偏油", "有点咸", "有点辣", "分量少"],
      }),
    );
    await saveFeedback(id, users[0], { labels: [] });
    assert.equal((await ownFeedback(id, users[0])).tags.length, 0);
    console.log("PASS tag selection limit and clearing");
    const forbidden = await pgSql(
      "select grantee from information_schema.role_table_grants where table_name in ('dish_feedback','dish_tags','dish_tag_votes','campus_user_sessions') and table_schema='public' and grantee in ('anon','authenticated','PUBLIC')",
    );
    assert.deepEqual(forbidden, []);
    console.log("PASS feedback and session tables private");
  } catch (error) {
    console.error(`Feedback acceptance failed at ${stage}.`);
    throw error;
  } finally {
    await pgDelete("menu_items", id);
    await pgSql(
      "delete from public.dish_tags where created_by=any($1::text[])",
      [users],
    );
  }
}
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Acceptance code:", error?.code || error?.name || "unknown");
    process.exit(1);
  });
