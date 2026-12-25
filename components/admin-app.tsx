"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ImagePlus,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Plus,
  Save,
  ShieldCheck,
  Upload,
  FileSpreadsheet,
  Activity,
  Download,
} from "lucide-react";
import { Brand } from "./brand";
import MenuEditor from "./menu-editor";
import TagModeration from "./tag-moderation";
import { rowIssues, type EditableMenuItem } from "@/lib/import-validation";
type Draft = {
  id: string;
  items: EditableMenuItem[];
  status: string;
  warning: string | null;
  created_at: string;
  kind: "photo" | "table" | "seed";
  dataset: "demo" | "live";
};
type Health = {
  database: { configured: boolean; ok: boolean; message: string };
  textConfigured: boolean;
  visionConfigured: boolean;
};
async function api(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作失败，请重试。");
  return data;
}
export default function AdminApp() {
  const [session, setSession] = useState<{
      authenticated: boolean;
      configured: boolean;
    } | null>(null),
    [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [warning, setWarning] = useState("");
  const [kind, setKind] = useState<"photo" | "table">("table"),
    [draftKind, setDraftKind] = useState<"photo" | "table" | "seed">("table");
  const [dataset, setDataset] = useState<"demo" | "live">("live"),
    [draftDataset, setDraftDataset] = useState<"demo" | "live">("live");
  const [canteen, setCanteen] = useState(""),
    [location, setLocation] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]),
    [draftId, setDraftId] = useState(""),
    [rows, setRows] = useState<EditableMenuItem[]>([]),
    [confirmed, setConfirmed] = useState(false),
    [status, setStatus] = useState("draft");
  const [duplicates, setDuplicates] = useState<"skip" | "update">("skip"),
    [health, setHealth] = useState<Health | null>(null),
    [aiReport, setAiReport] = useState("");
  const lock = useRef(false),
    fileInput = useRef<HTMLInputElement>(null);
  const issues = rowIssues(rows);
  const invalid = issues.some((x) => x.length > 0);
  async function load() {
    const current = await api("/api/admin/health");
    setHealth(current);
    if (current.database.configured) {
      try {
        const data = await api("/api/admin/imports");
        setDrafts(data.imports);
      } catch (e) {
        setError(e instanceof Error ? e.message : "无法读取草稿。");
      }
    }
  }
  useEffect(() => {
    api("/api/admin/session")
      .then(setSession)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (session?.authenticated) load().catch((e) => setError(e.message));
  }, [session?.authenticated]);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  async function run(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败，请重试。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const changeRows = (value: EditableMenuItem[]) => {
    setRows(value);
    setConfirmed(false);
  };
  const addRow = () =>
    changeRows([
      ...rows,
      {
        name: "",
        canteen,
        location: location || null,
        price: null,
        spice: null,
        ingredients: [],
        ingredients_verified: false,
      },
    ]);
  const openDraft = (draft: Draft) => {
    setDraftId(draft.id);
    setRows(draft.items);
    setWarning(draft.warning || "");
    setConfirmed(false);
    setStatus(draft.status);
    setDraftKind(draft.kind);
    setDraftDataset(draft.dataset);
    setSuccess("");
    setError("");
    setFile(null);
    setDuplicates("skip");
  };
  async function upload() {
    if (!file) throw new Error("请先选择文件。");
    const form = new FormData();
    form.set("dataset", dataset);
    if (kind === "photo") {
      form.set("photo", file);
      form.set("canteen", canteen);
      form.set("location", location);
    } else form.set("file", file);
    const data = await api(
      kind === "photo" ? "/api/admin/recognize" : "/api/admin/imports/preview",
      { method: "POST", body: form },
    );
    setDraftId(data.id);
    setRows(data.items);
    setDraftKind(kind);
    setDraftDataset(dataset);
    setStatus("draft");
    setConfirmed(false);
    setWarning(data.warning || "");
    setDuplicates("skip");
    await load();
  }
  async function save() {
    if (!confirmed || invalid)
      throw new Error("请先修正错误行并确认已经校对。");
    const data = await api("/api/admin/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: draftId,
        items: rows,
        confirmed: true,
        duplicates,
      }),
    });
    setStatus("confirmed");
    setSuccess(
      `已保存 ${data.count} 道菜，跳过 ${data.skipped} 道重复菜品。数据集：${draftDataset === "demo" ? "网络示例" : "真实校园"}。`,
    );
    await load();
  }
  return (
    <main className="admin-shell">
      <header className="admin-top">
        <Brand />
        <Link href="/">
          <ArrowLeft size={14} />
          回到今天吃什么
        </Link>
      </header>
      {!session ? (
        <div className="admin-login">
          <LoaderCircle className="spin" />
          <p>{error || "正在检查维护入口…"}</p>
          {error && (
            <button
              className="secondary-button"
              onClick={() => window.location.reload()}
            >
              重新连接
            </button>
          )}
        </div>
      ) : !session.authenticated ? (
        <section className="admin-login">
          <LockKeyhole size={28} />
          <h1>给每一餐，可靠的依据。</h1>
          <p>导入 Excel、CSV 或菜单照片，对照来源校对，确认后才会进入推荐。</p>
          {!session.configured && (
            <div className="admin-info">
              维护入口尚未启用，请在本地配置管理员口令和会话密钥。
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await api("/api/admin/session", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ password }),
                });
                setSession({ authenticated: true, configured: true });
                setPassword("");
              });
            }}
          >
            <label className="admin-field">
              管理员口令
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                maxLength={256}
                required
                disabled={busy || !session.configured}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="填写本地配置中的 ADMIN_PASSWORD"
              />
            </label>
            <button
              className="primary-button"
              disabled={busy || !session.configured}
            >
              {busy ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <LockKeyhole size={14} />
              )}
              登录维护入口
            </button>
          </form>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="admin-heading">
            <div className="results-eyebrow">MENU WORKSPACE</div>
            <div className="results-heading">
              <h1>一份真实菜单，一餐安心选择。</h1>
              <button
                className="text-button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api("/api/admin/session", { method: "DELETE" });
                    setSession({ ...session, authenticated: false });
                    setRows([]);
                    setDrafts([]);
                    setDraftId("");
                    setFile(null);
                  })
                }
              >
                <LogOut size={13} />
                退出
              </button>
            </div>
            <p>表格 / 照片 → 逐项校对 → 确认发布</p>
          </div>
          <section className="connection-panel">
            <div>
              <strong>
                <Activity size={15} />
                服务连接
              </strong>
              <p>{health?.database.message || "正在读取服务状态…"}</p>
              <div className="connection-badges">
                <span className={health?.database.ok ? "good" : ""}>
                  CloudBase：{health?.database.ok ? "已连接" : "待配置或检查"}
                </span>
                <span className={health?.textConfigured ? "good" : ""}>
                  文字 AI：{health?.textConfigured ? "已配置" : "待配置"}
                </span>
                <span className={health?.visionConfigured ? "good" : ""}>
                  图片 AI：{health?.visionConfigured ? "已配置" : "待配置"}
                </span>
              </div>
            </div>
            <div className="connection-actions">
              <button
                className="secondary-button"
                disabled={busy}
                onClick={() => void run(load)}
              >
                刷新连接
              </button>
              <button
                className="secondary-button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const report = await api("/api/admin/health", {
                      method: "POST",
                    });
                    setAiReport(
                      [
                        `文字：${report.text?.model || "未通过"}；图片：${report.vision?.model || "未通过"}；测试请求 ${report.requests} 次。`,
                        ...report.checks
                          .filter((x: { ok: boolean }) => !x.ok)
                          .map(
                            (x: { capability: string; message: string }) =>
                              `${x.capability}：${x.message}`,
                          ),
                      ].join(" "),
                    );
                  })
                }
              >
                检测 AI（最多6次）
              </button>
            </div>
            {aiReport && (
              <p className="diagnostic-report" role="status">
                {aiReport} 检测结果不修改本地配置；需要保存时运行 npm run
                ai:check。
              </p>
            )}
          </section>
          <div className="admin-info">
            <ShieldCheck
              size={14}
              style={{
                display: "inline",
                verticalAlign: "middle",
                marginRight: 6,
              }}
            />
            原始文件保存在私有云存储，草稿不会直接参与推荐。网络示例与真实校园菜单始终分开。
          </div>
          {error && (
            <div className="error-banner" role="alert">
              {error}
            </div>
          )}
          {success && (
            <div className="admin-toast" role="status">
              <Check size={14} style={{ display: "inline", marginRight: 6 }} />
              {success}
            </div>
          )}
          <div className="admin-workspace" style={{ marginTop: 24 }}>
            <section className="upload-panel">
              <h2>01 / 选择导入方式</h2>
              <div className="import-tabs">
                <button
                  className={kind === "table" ? "active" : ""}
                  disabled={busy}
                  onClick={() => {
                    setKind("table");
                    setFile(null);
                    if (fileInput.current) fileInput.current.value = "";
                  }}
                >
                  <FileSpreadsheet size={15} />
                  表格导入
                </button>
                <button
                  className={kind === "photo" ? "active" : ""}
                  disabled={busy}
                  onClick={() => {
                    setKind("photo");
                    setFile(null);
                    if (fileInput.current) fileInput.current.value = "";
                  }}
                >
                  <ImagePlus size={15} />
                  照片识别
                </button>
              </div>
              <label className="admin-field">
                导入到哪个菜单
                <select
                  value={dataset}
                  disabled={busy}
                  onChange={(e) =>
                    setDataset(e.target.value as "demo" | "live")
                  }
                >
                  <option value="live">真实校园菜单</option>
                  <option value="demo">网络示例菜单</option>
                </select>
              </label>
              {kind === "table" ? (
                <div className="template-links">
                  <span>先下载模板，每批最多50道菜</span>
                  <a href="/api/admin/imports/template?format=xlsx">
                    <Download size={13} />
                    Excel 模板
                  </a>
                  <a href="/api/admin/imports/template?format=csv">
                    <Download size={13} />
                    CSV 模板
                  </a>
                </div>
              ) : (
                <>
                  <label className="admin-field">
                    食堂名称 *
                    <input
                      value={canteen}
                      maxLength={80}
                      disabled={busy}
                      placeholder="真实食堂名称"
                      onChange={(e) => setCanteen(e.target.value)}
                    />
                  </label>
                  <label className="admin-field">
                    楼层 / 窗口
                    <input
                      value={location}
                      maxLength={120}
                      disabled={busy}
                      placeholder="未知可留空"
                      onChange={(e) => setLocation(e.target.value)}
                    />
                  </label>
                </>
              )}
              <label className="upload-area">
                <Upload size={25} />
                <span>
                  {file
                    ? file.name
                    : kind === "table"
                      ? "选择 Excel / CSV 文件"
                      : "选择菜单照片"}
                </span>
                <small>
                  {kind === "table"
                    ? ".xlsx / UTF-8 .csv · 不超过50行"
                    : "JPG / PNG / WebP"}{" "}
                  · 最大4MB
                </small>
                <input
                  ref={fileInput}
                  type="file"
                  aria-label={kind === "table" ? "菜单表格" : "菜单照片"}
                  accept={
                    kind === "table"
                      ? ".xlsx,.csv"
                      : "image/jpeg,image/png,image/webp"
                  }
                  disabled={busy}
                  onChange={(e) => {
                    const next = e.target.files?.[0];
                    if (next && next.size > 4 * 1024 * 1024) {
                      setError("文件请小于4MB。");
                      e.target.value = "";
                      return;
                    }
                    setFile(next || null);
                  }}
                />
              </label>
              <button
                className="primary-button"
                disabled={
                  busy || !file || (kind === "photo" && !canteen.trim())
                }
                onClick={() => void run(upload)}
              >
                {busy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Upload size={15} />
                )}
                上传并预览
              </button>
              <div className="draft-list">
                <h3>最近导入 · {drafts.length} 份</h3>
                {drafts.length === 0 && (
                  <p className="subtitle">还没有导入记录。</p>
                )}
                {drafts.map((draft) => (
                  <button
                    key={draft.id}
                    className={draft.id === draftId ? "active" : ""}
                    disabled={busy}
                    onClick={() => openDraft(draft)}
                  >
                    {draft.items[0]?.canteen || "待校对菜单"} ·{" "}
                    {draft.items.length} 道
                    <span>
                      {draft.dataset === "demo" ? "网络示例" : "真实校园"} /{" "}
                      {draft.status === "confirmed" ? "已确认" : "草稿"}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="review-panel">
              <h2>02 / 对照来源，逐项校对</h2>
              <p className="subtitle">
                菜名、食堂必填，未知信息留空。导入结果不会自动确认完整食材。
              </p>
              {!draftId ? (
                <div className="review-empty">
                  <div>
                    <FileSpreadsheet size={42} />
                    <p>
                      下载模板，填好今天的菜单；
                      <br />
                      或者上传一张清晰的菜单照片。
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {warning && (
                    <div className="admin-info" role="status">
                      {warning}
                    </div>
                  )}
                  {status === "confirmed" && (
                    <div className="admin-toast">
                      这份菜单已确认，不能重复提交。
                    </div>
                  )}
                  <div className="review-toolbar">
                    <span className="subtitle" style={{ margin: 0 }}>
                      {draftDataset === "demo" ? "网络示例" : "真实校园"} ·{" "}
                      {rows.length} 道菜 ·{" "}
                      {issues.filter((x) => x.length).length} 行待修正
                    </span>
                    {draftKind !== "seed" && (
                      <a
                        href={`/api/admin/source/${draftId}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        查看来源{draftKind === "photo" ? "照片" : "表格"} ↗
                      </a>
                    )}
                  </div>
                  {draftKind === "photo" && (
                    <img
                      className="photo-preview"
                      src={preview || `/api/admin/source/${draftId}`}
                      alt="菜单来源照片"
                    />
                  )}
                  <MenuEditor
                    rows={rows}
                    disabled={busy || status === "confirmed"}
                    onChange={changeRows}
                  />
                  <fieldset
                    disabled={busy || status === "confirmed"}
                    className="editor-fieldset"
                  >
                    <button
                      className="text-button"
                      style={{ marginTop: 12 }}
                      disabled={rows.length >= 50}
                      onClick={addRow}
                    >
                      <Plus size={14} />
                      手动添加一道菜
                    </button>
                    <label className="admin-field" style={{ marginTop: 12 }}>
                      与已发布菜品重复时
                      <select
                        value={duplicates}
                        onChange={(e) => {
                          setDuplicates(e.target.value as "skip" | "update");
                          setConfirmed(false);
                        }}
                      >
                        <option value="skip">跳过重复项（默认）</option>
                        <option value="update">
                          更新相同食堂、窗口和菜名的记录
                        </option>
                      </select>
                    </label>
                    <label className="confirm-label">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      我已核对菜名、价格、位置和资料来源，未知内容已留空。
                    </label>
                    <div className="admin-actions">
                      <span className="subtitle">
                        {invalid
                          ? "请先修正表格中的错误行。"
                          : "确认后才会进入对应数据集。"}
                      </span>
                      <button
                        className="primary-button"
                        disabled={!confirmed || invalid || rows.length === 0}
                        onClick={() => void run(save)}
                      >
                        {busy ? (
                          <LoaderCircle size={15} className="spin" />
                        ) : (
                          <Save size={15} />
                        )}
                        确认保存菜单
                      </button>
                    </div>
                  </fieldset>
                </>
              )}
            </section>
          </div>
          <TagModeration />
          <footer className="admin-footer">
            原始导入文件与识别草稿保存在服务器；未确认的手动修改仅保留在当前页面。首次接入请按照运行说明创建
            CloudBase 环境并设置私有访问规则。
          </footer>
        </>
      )}
    </main>
  );
}
