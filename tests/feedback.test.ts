import { describe, it, expect, vi, beforeEach } from "vitest";
const database = vi.hoisted(() => ({ sql: vi.fn(), configured: true }));
vi.mock("../lib/cloudbase-pg", () => ({
  pgMode: () => database.configured,
  pgSql: database.sql,
}));
vi.mock("../lib/cloudbase", () => ({
  cloudConfigured: () => database.configured,
}));
vi.mock("../lib/db", () => ({ getMenu: vi.fn(async () => []) }));
import {
  feedbackInputSchema,
  tagLabelSchema,
  normalizeTag,
} from "../lib/feedback-types";
import { feedbackSummaries, saveFeedback, ownFeedback } from "../lib/feedback";
beforeEach(() => {
  database.sql.mockReset();
  database.configured = true;
});
describe("口味标签与公共统计", () => {
  it("规范化全角与空白，同名去重", () => {
    expect(normalizeTag(" ＡＢＣ　口味 ")).toBe("abc 口味");
    expect(tagLabelSchema.parse(" 有点咸 ")).toBe("有点咸");
  });
  it("拒绝网址、联系方式、纯符号与过长标签", () => {
    for (const text of [
      "https://a.cn",
      "www.a.cn",
      "a@b.cn",
      "!!!",
      "a",
      "这是一条超过十二个字符的口味评价",
    ])
      expect(tagLabelSchema.safeParse(text).success).toBe(false);
  });
  it("限定三个标签与互斥点赞值，拒绝伪造用户字段", () => {
    expect(
      feedbackInputSchema.safeParse({
        labels: ["有点咸", "偏淡", "偏油", "有点辣"],
      }).success,
    ).toBe(false);
    expect(feedbackInputSchema.safeParse({ reaction: 2 }).success).toBe(false);
    expect(
      feedbackInputSchema.safeParse({ reaction: 1, userId: "someone" }).success,
    ).toBe(false);
    expect(
      feedbackInputSchema.safeParse({ labels: [], reaction: 0 }).success,
    ).toBe(true);
  });
  it("按人数及名称展示前三，不暴露统计中的用户信息", async () => {
    database.sql
      .mockResolvedValueOnce([{ dish_id: "dish", likes: 3, dislikes: 1 }])
      .mockResolvedValueOnce([
        { dish_id: "dish", id: "4", label: "偏油", count: 1 },
        { dish_id: "dish", id: "1", label: "有点咸", count: 4 },
        { dish_id: "dish", id: "2", label: "有点辣", count: 2 },
        { dish_id: "dish", id: "3", label: "分量足", count: 2 },
      ]);
    const result = (await feedbackSummaries(["dish"])).dish;
    expect(result.likes).toBe(3);
    expect(result.dislikes).toBe(1);
    expect(result.topTags.map((x) => x.count)).toEqual([4, 2, 2]);
    expect(result.topTags.slice(1).map((x) => x.label)).toEqual(
      ["分量足", "有点辣"].sort((a, b) => a.localeCompare(b, "zh-CN")),
    );
    expect(result.topTags[0]).toEqual({ id: "1", label: "有点咸", count: 4 });
  });
  it("没有服务时明确不可用而不假造票数", async () => {
    database.configured = false;
    expect((await feedbackSummaries(["dish"])).dish).toEqual({
      likes: 0,
      dislikes: 0,
      topTags: [],
      available: false,
    });
    expect(database.sql).not.toHaveBeenCalled();
  });
  it("提交标签规范化去重，身份只使用服务端参数", async () => {
    database.sql.mockResolvedValueOnce([]);
    await saveFeedback("dish", "verified-user", {
      labels: [" 有点咸 ", "有点咸"],
    });
    const args = database.sql.mock.calls[0][1];
    expect(args[0]).toBe("dish");
    expect(args[1]).toBe("verified-user");
    expect(JSON.parse(args[3])).toEqual([{ label: "有点咸", key: "有点咸" }]);
  });
  it("点赞与标签分别更新，不互相覆盖", async () => {
    database.sql.mockResolvedValue([]);
    await saveFeedback("dish", "user", { reaction: -1 });
    expect(database.sql.mock.calls[0][1]).toEqual(["dish", "user", -1, null]);
    await saveFeedback("dish", "user", { labels: [] });
    expect(database.sql.mock.calls[1][1]).toEqual(["dish", "user", null, "[]"]);
  });
  it("被拒绝标签返回可修复错误，个人审核状态单独读取", async () => {
    database.sql.mockRejectedValueOnce(new Error("TAG_REJECTED"));
    await expect(
      saveFeedback("dish", "user", { labels: ["奇怪口味"] }),
    ).rejects.toThrow("未通过审核");
    database.sql
      .mockResolvedValueOnce([{ reaction: 1 }])
      .mockResolvedValueOnce([{ id: "t", label: "新口味", status: "pending" }]);
    expect(await ownFeedback("dish", "user")).toEqual({
      reaction: 1,
      tags: [{ id: "t", label: "新口味", status: "pending" }],
    });
  });
});
