import { pgMode, pgSql } from "./cloudbase-pg";
import { cloudConfigured } from "./cloudbase";
import { getMenu, type Dataset } from "./db";
import { sampleMenu } from "./sample-menu";
import { AppError } from "./errors";
import {
  emptyFeedback,
  normalizeTag,
  type FeedbackSummary,
  type TagCount,
  type OwnFeedback,
  feedbackInputSchema,
} from "./feedback-types";
export const feedbackConfigured = () => pgMode() && cloudConfigured();
export async function findDish(id: string, mode: Dataset) {
  const menu = cloudConfigured()
    ? await getMenu(mode)
    : mode === "demo"
      ? sampleMenu
      : [];
  const dish = menu.find((x) => x.id === id);
  if (!dish) throw new AppError(404, "这道菜不存在或已从当前菜单移除。");
  return dish;
}
export async function feedbackSummaries(
  ids: string[],
): Promise<Record<string, FeedbackSummary>> {
  const result = Object.fromEntries(
    ids.map((id) => [id, emptyFeedback(feedbackConfigured())]),
  );
  if (!ids.length || !feedbackConfigured()) return result;
  const reactions = (await pgSql(
    "select dish_id,count(*) filter(where reaction=1)::int likes,count(*) filter(where reaction=-1)::int dislikes from public.dish_feedback where dish_id=any($1::text[]) group by dish_id",
    [ids],
  )) as { dish_id: string; likes: number; dislikes: number }[];
  const tags = (await pgSql(
    "select v.dish_id,t.id,t.label,count(distinct v.user_id)::int count from public.dish_tag_votes v join public.dish_tags s on s.id=v.tag_id join public.dish_tags t on t.id=coalesce(s.merged_into,s.id) where v.dish_id=any($1::text[]) and t.status='approved' group by v.dish_id,t.id,t.label",
    [ids],
  )) as (TagCount & { dish_id: string })[];
  for (const row of reactions)
    if (result[row.dish_id])
      Object.assign(result[row.dish_id], {
        likes: row.likes,
        dislikes: row.dislikes,
      });
  for (const id of ids)
    result[id].topTags = tags
      .filter((x) => x.dish_id === id)
      .sort(
        (a, b) =>
          b.count - a.count ||
          a.label.localeCompare(b.label, "zh-CN") ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 3)
      .map(({ id, label, count }) => ({ id, label, count }));
  return result;
}
export async function tagStatistics(dish: string): Promise<TagCount[]> {
  if (!feedbackConfigured()) return [];
  const rows = (await pgSql(
    "select t.id,t.label,count(distinct v.user_id)::int count from public.dish_tags t left join public.dish_tags s on coalesce(s.merged_into,s.id)=t.id left join public.dish_tag_votes v on v.tag_id=s.id and v.dish_id=$1 where t.status='approved' group by t.id,t.label",
    [dish],
  )) as TagCount[];
  return rows.sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-CN"),
  );
}
export async function ownFeedback(
  dish: string,
  user: string,
): Promise<OwnFeedback> {
  const rows = await pgSql(
    "select reaction from public.dish_feedback where dish_id=$1 and user_id=$2",
    [dish, user],
  );
  const tags = await pgSql(
    "select distinct t.id,t.label,t.status from public.dish_tag_votes v join public.dish_tags s on s.id=v.tag_id join public.dish_tags t on t.id=coalesce(s.merged_into,s.id) where v.dish_id=$1 and v.user_id=$2",
    [dish, user],
  );
  return { reaction: rows[0]?.reaction || 0, tags };
}
export async function saveFeedback(dish: string, user: string, input: unknown) {
  if (!feedbackConfigured())
    throw new AppError(
      503,
      "评价服务需要已初始化的 CloudBase PostgreSQL 环境。",
    );
  const data = feedbackInputSchema.parse(input);
  const labels =
    data.labels === undefined
      ? null
      : [
          ...new Map(
            data.labels.map((label) => [
              normalizeTag(label),
              { label, key: normalizeTag(label) },
            ]),
          ).values(),
        ];
  try {
    await pgSql("select public.save_dish_feedback($1,$2,$3,$4::jsonb)", [
      dish,
      user,
      data.reaction ?? null,
      labels === null ? null : JSON.stringify(labels),
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes("TAG_REJECTED"))
      throw new AppError(400, "所选标签未通过审核，请移除后重新提交。");
    throw error;
  }
}
export const listReviewTags = () =>
  pgSql(
    "select id,label,status,preset,merged_into,created_at from public.dish_tags order by created_at desc limit 500",
  );
export async function reviewTag(id: string, action: string, target?: string) {
  try {
    await pgSql("select public.review_dish_tag($1::uuid,$2,$3::uuid)", [
      id,
      action,
      target || null,
    ]);
  } catch (error) {
    if (error instanceof Error && /INVALID_/.test(error.message))
      throw new AppError(400, "标签或合并目标无效，请刷新后重试。");
    throw error;
  }
}
