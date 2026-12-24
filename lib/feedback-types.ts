import { z } from "zod";
export const PRESET_TAGS = [
  "有点咸",
  "偏淡",
  "有点辣",
  "偏油",
  "分量足",
  "分量少",
  "性价比高",
  "口感好",
];
export type TagCount = { id: string; label: string; count: number };
export type FeedbackSummary = {
  likes: number;
  dislikes: number;
  topTags: TagCount[];
  available: boolean;
};
export type OwnFeedback = {
  reaction: -1 | 0 | 1;
  tags: { id: string; label: string; status: string }[];
};
export const emptyFeedback = (available = true): FeedbackSummary => ({
  likes: 0,
  dislikes: 0,
  topTags: [],
  available,
});
export function normalizeTag(label: string) {
  return label.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export const tagLabelSchema = z
  .string()
  .transform((x) => x.normalize("NFKC").trim().replace(/\s+/gu, " "))
  .refine(
    (x) => [...x].length >= 2 && [...x].length <= 12,
    "标签需为2～12个字符",
  )
  .refine(
    (x) =>
      /[\p{L}\p{N}]/u.test(x) &&
      !/(?:https?:|www\.|\.[a-z]{2,}(?:\/|$)|[@<>\n\r])/iu.test(x),
    "标签不能包含网址、联系方式或纯符号",
  );
export const feedbackInputSchema = z
  .object({
    reaction: z.union([z.literal(-1), z.literal(0), z.literal(1)]).optional(),
    labels: z.array(tagLabelSchema).max(3).optional(),
  })
  .strict()
  .refine(
    (x) => x.reaction !== undefined || x.labels !== undefined,
    "请提交评价",
  );
