"use client";
import { useEffect, useState } from "react";
import { Check, RefreshCw, Tags, X, Merge } from "lucide-react";
type Tag = {
  id: string;
  label: string;
  status: string;
  preset: boolean;
  merged_into: string | null;
};
export default function TagModeration() {
  const [tags, setTags] = useState<Tag[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("pending"),
    [targets, setTargets] = useState<Record<string, string>>({}),
    [notice, setNotice] = useState("");
  async function load() {
    const response = await fetch("/api/admin/tags", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "标签读取失败");
    setTags(data.tags);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  async function review(tag: Tag, action: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: tag.id,
          action,
          ...(action === "merge" ? { target: targets[tag.id] } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "审核失败");
      await load();
      setNotice("标签审核已保存，公开统计已更新。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "审核失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="tag-moderation">
      <div className="moderation-heading">
        <div>
          <h2>
            <Tags size={19} />
            口味标签审核
          </h2>
          <p>新标签通过后公开；合并到已有标签时，同一账号只计一票。</p>
        </div>
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() => {
            setError("");
            void load().catch((e) => setError(e.message));
          }}
        >
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <label className="moderation-filter">
        查看
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="pending">待审核</option>
          <option value="approved">已通过</option>
          <option value="rejected">已拒绝</option>
          <option value="merged">已合并</option>
          <option value="all">全部</option>
        </select>
      </label>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="feedback-notice" role="status">
          {notice}
        </p>
      )}
      <div className="moderation-list">
        {tags
          .filter((tag) => filter === "all" || tag.status === filter)
          .map((tag) => (
            <article key={tag.id}>
              <div>
                <strong>{tag.label}</strong>
                <small>
                  {tag.preset
                    ? "系统预设"
                    : {
                        pending: "待审核",
                        approved: "已通过",
                        rejected: "未通过",
                        merged: "已合并",
                      }[tag.status as "pending"]}
                  {tag.merged_into
                    ? ` → ${tags.find((x) => x.id === tag.merged_into)?.label || "已有标签"}`
                    : ""}
                </small>
              </div>
              {!tag.preset && tag.status !== "merged" && (
                <div className="moderation-actions">
                  {tag.status !== "approved" && (
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void review(tag, "approve")}
                    >
                      <Check size={13} />
                      通过
                    </button>
                  )}
                  {tag.status !== "rejected" && (
                    <button
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void review(tag, "reject")}
                    >
                      <X size={13} />
                      拒绝
                    </button>
                  )}
                  <select
                    aria-label={`将${tag.label}合并到`}
                    value={targets[tag.id] || ""}
                    disabled={busy}
                    onChange={(e) =>
                      setTargets({ ...targets, [tag.id]: e.target.value })
                    }
                  >
                    <option value="">选择合并目标</option>
                    {tags
                      .filter((x) => x.status === "approved" && x.id !== tag.id)
                      .map((x) => (
                        <option value={x.id} key={x.id}>
                          {x.label}
                        </option>
                      ))}
                  </select>
                  <button
                    className="secondary-button"
                    disabled={busy || !targets[tag.id]}
                    onClick={() => void review(tag, "merge")}
                  >
                    <Merge size={13} />
                    合并
                  </button>
                </div>
              )}
            </article>
          ))}
        {!tags.some((tag) => filter === "all" || tag.status === filter) && (
          <p className="detail-muted">这个分类下暂时没有标签。</p>
        )}
      </div>
    </section>
  );
}
