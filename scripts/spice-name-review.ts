/**
 * Read-only generator for the provisional, name-only spice tag table.
 *
 * It reads menu_items (SELECT only) and classifies every dish name with
 * classifyNameSpice(). It never writes to CloudBase and never reads photos,
 * ingredients or user reviews. Outputs:
 *   docs/spice-name-tags.json   full machine-readable table with review columns
 *   docs/spice-name-review.csv  same rows for manual review in Excel
 *   docs/spice-name-review.md   human-friendly summary
 *
 * Usage: npx tsx scripts/spice-name-review.ts
 */
import fs from "node:fs";
import path from "node:path";

async function main() {
  if (fs.existsSync(path.join(process.cwd(), ".env.local"))) process.loadEnvFile(path.join(process.cwd(), ".env.local"));
  const [{ pgSql }, { classifyNameSpice }] = await Promise.all([import("../lib/cloudbase-pg"), import("../lib/spice")]);
  const raw = (await pgSql(
    "select id, data->>'dataset' as dataset, data->>'name' as name, data->>'price' as price, data->>'category' as category, data->>'subcategory' as subcategory, data->>'category_verified' as category_verified, data->>'meal_kind' as meal_kind, data->>'spice' as stored_spice from public.menu_items order by data->>'dataset', data->>'name'",
    [],
  )) as { id: string; dataset: string; name: string; price: string | null; category: string | null; subcategory: string | null; category_verified: string | null; meal_kind: string | null; stored_spice: string | null }[];

  const rows = raw.map((row) => {
    const j = classifyNameSpice(row.name);
    const applied = j.level !== null;
    const status = applied ? "provisional_applied_pending_review" : j.confidence === "uncertain" ? "needs_human_decision" : "no_name_evidence";
    return {
      dataset: row.dataset,
      id: row.id,
      name: row.name,
      price: row.price === null ? "" : Number(row.price),
      category: row.category ?? "",
      subcategory: row.subcategory ?? "",
      category_verified: row.category_verified === "true",
      meal_kind: row.meal_kind ?? "",
      stored_spice_in_db: row.stored_spice ?? "",
      proposed_tag: j.level ?? "",
      status,
      confidence: j.confidence,
      suggested_if_undecided: j.level ?? j.suggested ?? "",
      evidence: j.reason ?? "",
      provisional: applied,
      human_decision: "",
      human_note: "",
    };
  });
  const order: Record<string, number> = { provisional_applied_pending_review: 0, needs_human_decision: 1, no_name_evidence: 2 };
  const levelOrder: Record<string, number> = { hot: 0, mild: 1, none: 2 };
  rows.sort((a, b) => (a.dataset === b.dataset ? 0 : a.dataset === "live" ? -1 : 1) || order[a.status] - order[b.status] || (levelOrder[a.proposed_tag] ?? 9) - (levelOrder[b.proposed_tag] ?? 9) || a.name.localeCompare(b.name, "zh-CN"));

  const count = (dataset: string) => {
    const subset = rows.filter((r) => r.dataset === dataset);
    return {
      total: subset.length,
      appliedHot: subset.filter((r) => r.proposed_tag === "hot").length,
      appliedMild: subset.filter((r) => r.proposed_tag === "mild").length,
      appliedNone: subset.filter((r) => r.proposed_tag === "none").length,
      needsHumanDecision: subset.filter((r) => r.status === "needs_human_decision").length,
      noNameEvidence: subset.filter((r) => r.status === "no_name_evidence").length,
    };
  };

  const table = {
    schemaVersion: 1,
    kind: "provisional name-only spice tag table",
    language: "zh-CN",
    generatedAt: new Date().toISOString(),
    reviewStatus: "pending_human_review",
    source: "CloudBase public.menu_items → data.name only (SELECT read-only). Raw menu rows were not modified.",
    semantics: {
      hot: "菜名初判为辣味（待人工审查）",
      mild: "菜名明确写微辣（待人工审查）",
      none: "菜名明确写不辣/无辣/免辣（待人工审查）",
      "": "未贴辣度标签：可能是 needs_human_decision（名称两可）或 no_name_evidence（名称无辣度线索）；两者都不等于不辣",
      runtime: "lib/spice.ts classifyNameSpice() is the single source of truth; this table is a generated review snapshot.",
    },
    counts: { live: count("live"), demo: count("demo") },
    rules: [
      "先去掉“麻辣烫/麻辣拌”这类中性锅名，看括号里的真实口味和其余文字，避免把锅名本身当辣度。",
      "菜名明确写“不辣/无辣/免辣/不要辣” → none；明确写“微辣” → mild；若同一混合 SKU 还含其他辛辣字样（如不辣鸡肉卷+香辣鸡翅）→ 按辣处理。",
      "普通“辣”字（香辣/麻辣/酸辣/辣子/辣堡/辣肉…；甜辣、上海辣肉面按常见口味归 mild）、剁椒、泡椒、麻椒、毛血旺、口水鸡 → hot。",
      "水煮（除水煮蛋/水煮鸡胸肉等）按川式水煮菜名初判 hot；重庆小面、火鸡面、小炒黄牛肉按常见做法初判 hot；标 heuristic 待人工审。",
      "公开资料与常见做法显示通常微辣/可能微辣的名称 → mild（semantic）：上海辣肉面、甜辣、椒麻/藤椒、鱼香/宫保/回锅肉/农家小炒肉/小炒肉/小炒鸡/生炒鸡/农家一碗香、青椒/尖椒、酸汤系列、油泼面/臊子面/拌面皮、酸菜面、柠檬手撕鸡、黑臭豆腐、麻酱味麻辣拌；骨汤微辣按 explicit mild。",
      "番茄味麻辣烫按公开做法通常不辣或辣度很低 → none（semantic，仍标待审）；麻辣烫/麻辣拌未标清淡口味仍按麻辣 base 初判 hot。",
      "其余不含任何辛辣线索的具体菜名/饮品/甜品 → 按名称语义初判 none（semantic，provisional，待人工审）；这是菜名初标，不是店家核实。",
      "自选/双拼类组合（超值自选N件套、一荤两素、两荤两素、实惠/轻享/任意双拼等）没有固定菜品与做法 → 保持 unknown（needs_human_decision），不猜辣度。",
    ],
    rows,
  };

  const docs = path.join(process.cwd(), "docs");
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(docs, "spice-name-tags.json"), JSON.stringify(table, null, 2) + "\n", "utf8");

  const columns: (keyof (typeof rows)[number])[] = ["dataset", "id", "name", "price", "category", "subcategory", "category_verified", "meal_kind", "stored_spice_in_db", "proposed_tag", "status", "confidence", "suggested_if_undecided", "evidence", "provisional", "human_decision", "human_note"];
  const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const csv = [columns.join(","), ...rows.map((row) => columns.map((col) => csvCell(row[col])).join(","))].join("\r\n");
  fs.writeFileSync(path.join(docs, "spice-name-review.csv"), "\ufeff" + csv + "\r\n", "utf8");

  const md: string[] = [];
  md.push("# 菜名辣度初标 · 人工审查表", "", `> 生成时间：${table.generatedAt}　状态：**待人工审查**　运行时来源：\`lib/spice.ts → classifyNameSpice()\``, "> 只按菜名判断、只读数据库生成；没有修改 CloudBase 原始菜单，也没有使用照片、配料或评价作为辣度依据。", "");
  md.push("## 总览", "", "| 数据集 | 总数 | 初标 hot | 初标 mild | 初标 none | 名称两可待人工决定 | 名称无线索（保持未知） |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const m of ["live", "demo"] as const) { const c = table.counts[m]; md.push(`| ${m} | ${c.total} | ${c.appliedHot} | ${c.appliedMild} | ${c.appliedNone} | ${c.needsHumanDecision} | ${c.noNameEvidence} |`); }
  md.push("", "> `hot/mild/none` 都只是**菜名初标**，证据卡已标 `provisional`，文案写“菜名初标，待人工审查”。没有标签的菜 **不等于不辣**。完整 373 行（含待审和无线索）见 [CSV](spice-name-review.csv) / [JSON](spice-name-tags.json)。", "");
  for (const m of ["live", "demo"] as const) {
    md.push(`## ${m} · 已初标（待你确认）`, "", "| 初标 | 菜名 | 价格 | 已核实分类 | 依据 |", "|---|---|---:|---|---|");
    for (const r of rows.filter((x) => x.dataset === m && x.proposed_tag)) md.push(`| ${r.proposed_tag} | ${r.name.replace(/\|/g, "\\|")} | ${r.price === "" ? "—" : "¥" + r.price} | ${r.category_verified ? `${r.category} / ${r.subcategory}` : "未核实"} | ${r.evidence.replace(/\|/g, "\\|")} |`);
    md.push("", `## ${m} · 名称两可，未贴标签，等你拍板`, "", "| 建议（非约束） | 菜名 | 价格 | 已核实分类 | 为什么拿不准 |", "|---|---|---:|---|---|");
    for (const r of rows.filter((x) => x.dataset === m && x.status === "needs_human_decision")) md.push(`| ${r.suggested_if_undecided || "待定"} | ${r.name.replace(/\|/g, "\\|")} | ${r.price === "" ? "—" : "¥" + r.price} | ${r.category_verified ? `${r.category} / ${r.subcategory}` : "未核实"} | ${r.evidence.replace(/\|/g, "\\|")} |`);
    md.push("");
  }
  md.push("## 人工审查怎么改", "", "1. 直接在 `spice-name-review.csv` 的 `human_decision` 填 `hot` / `mild` / `none` / `unknown`（或保持空白表示同意初值），`human_note` 写原因。", "2. 或在聊天里告诉我「某菜应改为…」；我会把确认结果写回规则/人工覆盖表并更新运行时标签，再刷新本表。", "3. 本表生成后不会自动采纳人工修改；当前运行时仍使用 `classifyNameSpice()` 的初版规则。", "");
  fs.writeFileSync(path.join(docs, "spice-name-review.md"), md.join("\n"), "utf8");

  console.log("spice-name review generated:", JSON.stringify(table.counts));
  console.log("applied tags:", rows.filter((r) => r.proposed_tag).length, "needs review:", rows.filter((r) => r.status === "needs_human_decision").length);
}
main().catch((error) => { console.error(error instanceof Error ? error.message : "生成辣度审查表失败"); process.exit(1); });
