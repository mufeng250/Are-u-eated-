/**
 * Local evaluation harness for the experimental Agent planner.
 *
 * Reads the maintainer's existing local .env.local ONLY for this developer
 * evaluation; the public /api/agent/recommend route still uses each account's
 * own encrypted API settings. Never prints credentials.
 *
 * Usage: npx tsx scripts/agent-evaluate.ts [--out docs/agent-evaluation.json] [case-name]
 */
import fs from "node:fs";
import path from "node:path";

async function main() {
const root = process.cwd();
const envFile = path.join(root, ".env.local");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outPath = outIndex >= 0 ? args[outIndex + 1] : "docs/agent-evaluation.json";
const only = args.find((arg, index) => !arg.startsWith("--") && index !== outIndex + 1 && arg !== outPath);

const [{ getMenu, dbConfigured }, { sampleMenu }, { withSpiceEvidence }, { feedbackSummaries }, { aiJson }, { parseLocal, mergeExtracted }, { constraintsSchema, defaultConstraints }, { buildEvidenceCards }, { runMealAgent }, { AGENT_EXTRACT_PROMPT }, { detectMealIntent }] = await Promise.all([
  import("../lib/db"),
  import("../lib/sample-menu"),
  import("../lib/spice"),
  import("../lib/feedback"),
  import("../lib/ai"),
  import("../lib/engine"),
  import("../lib/types"),
  import("../lib/knowledge/cards"),
  import("../lib/agent/loop"),
  import("../lib/agent/prompts"),
  import("../lib/intent"),
]);

const provider = process.env.AGENT_EVAL_PROVIDER === "vision" ? "vision" : "text";
const pick = (...values: (string | undefined)[]) => values.find((value) => value && value.trim())?.trim().replace(/^"|"$/g, "") || "";
const apiKey = provider === "vision" ? pick(process.env.AI_VISION_API_KEY, process.env.AI_API_KEY) : pick(process.env.AI_API_KEY);
const base = provider === "vision" ? pick(process.env.AI_VISION_BASE_URL, process.env.AI_BASE_URL) || "https://botcf.com/v1" : pick(process.env.AI_BASE_URL) || "https://botcf.com/v1";
const modelName = pick(process.env.AGENT_EVAL_MODEL) || (provider === "vision" ? pick(process.env.AI_VISION_MODEL) : pick(process.env.AI_TEXT_MODEL));
const protocol = (pick(process.env.AGENT_EVAL_PROTOCOL) || (provider === "vision" ? pick(process.env.AI_VISION_PROTOCOL) : pick(process.env.AI_TEXT_PROTOCOL)) || "auto") as "auto" | "chat" | "responses";
if (!apiKey || !modelName) {
  console.error("缺少本地 AI_API_KEY / AI_TEXT_MODEL，无法做真实模型评测。");
  process.exit(2);
}

type EvalCase = {
  name: string;
  mode: "live" | "demo";
  message: string;
  recommendationType: "single" | "bundle";
  composition: { main: number; snack: number; drink: number; soup: number; dessert: number };
  rules?: string;
  /** When the hard-constraint pool makes a compliant plan impossible, an honest refusal is the safe outcome. */
  expectRefusal?: boolean;
};
const NONE = { main: 0, snack: 0, drink: 0, soup: 0, dessert: 0 };
const allCases: EvalCase[] = [
  { name: "不辣整餐-真实菜单", mode: "live", message: "20元以内，不辣，想吃饭配一杯喝的", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 }, rules: "- 喜欢热乎、有汤的东西，晚上不太想吃油炸\n- 愿意尝试没去过的窗口，但别天天吃面" },
  { name: "快餐西餐类-真实菜单", mode: "live", message: "20以内，快餐西餐类", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "示例不辣-主食+饮品", mode: "demo", message: "20元以内，不辣，想吃饭配一杯喝的", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "示例预算冲突-原截图-折中替代", mode: "demo", message: "20元以内，不辣，想吃饭配一杯喝的", recommendationType: "bundle", composition: { ...NONE, main: 1, snack: 1, drink: 1 } },
  { name: "热乎单品-真实菜单", mode: "live", message: "15元左右，想吃点热乎的，不要面", recommendationType: "single", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "主食辣-其他不限-真实菜单", mode: "live", message: "40元以内，主食要辣的，其他不限", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "预算吃紧-真实菜单", mode: "live", message: "15元左右，想吃饭，能吃饱就行", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "鸡蛋过敏-真实菜单-AI保守折中", mode: "live", message: "20元以内，想吃饭配饮料，鸡蛋过敏", recommendationType: "bundle", composition: { ...NONE, main: 1, drink: 1 } },
  { name: "示例菜单-甜饮", mode: "demo", message: "10块左右，想喝点甜的，别太腻", recommendationType: "single", composition: { ...NONE, main: 1, drink: 1 } },
];
const cases = allCases.filter((item) => !only || item.name.includes(only));

const { createAgentModel } = await import("../lib/agent/model");
const baseModel = createAgentModel({ base, key: apiKey, model: modelName, protocol, personal: true }, { timeoutMs: 70000, maxAttempts: 4, onAttempt: ({ attempt, ms, error }) => console.log(`  [model attempt ${attempt} ${ms}ms${error ? ` failed: ${error}` : ""}]`) });
const model = async (system: string, user: string, signal?: AbortSignal) => {
  if (process.env.AGENT_EVAL_DUMP_DIR) {
    const stamp = Date.now();
    fs.mkdirSync(process.env.AGENT_EVAL_DUMP_DIR, { recursive: true });
    fs.writeFileSync(path.join(process.env.AGENT_EVAL_DUMP_DIR, `payload-${stamp}.json`), JSON.stringify({ base, model: modelName, protocol, system, user }), "utf8");
  }
  return baseModel(system, user, signal);
};

const reports: unknown[] = [];
let passed = 0;
let honestRefusals = 0;
let partialPlans = 0;
for (const item of cases) {
  const started = Date.now();
  process.stdout.write(`\n=== ${item.name} ===\n`);
  try {
    let c = parseLocal(item.message, defaultConstraints);
    const raw = await model(AGENT_EXTRACT_PROMPT, JSON.stringify({ message: item.message }));
    const parsed = constraintsSchema.safeParse(raw);
    if (!parsed.success) throw new Error("需求抽取格式异常");
    c = mergeExtracted(c, parsed.data);
    if (c.budget === null) c.budget = 15;
    console.log(`  约束：${JSON.stringify(c)}`);
    const intent = detectMealIntent(item.message);
    const type = intent.bundle ? "bundle" : item.recommendationType;
    const composition = intent.composition ?? item.composition;
    const menu = (dbConfigured() ? await getMenu(item.mode) : item.mode === "demo" ? sampleMenu : []).map(withSpiceEvidence);
    const feedbackByDish = await feedbackSummaries(menu.map((dish) => dish.id)).catch(() => ({}));
    const cards = buildEvidenceCards(menu, { mode: item.mode, feedbackByDish });
    const traceLines: string[] = [];
    const outcome = await runMealAgent({
      menu, cards, mode: item.mode, message: item.message, recommendationType: type, composition, constraints: c, userRules: item.rules,
      model, maxSteps: 8, maxRepairs: 2,
      onTrace: (event) => {
        let line = "";
        if (event.type === "status") line = `  · ${event.message}`;
        else if (event.type === "model") line = `  AI→ ${event.action}${event.note ? `：${event.note}` : ""}`;
        else if (event.type === "tool") line = `  🔧 ${event.tool} → ${event.ok ? "" : "失败 "}${event.summary}`;
        else if (event.type === "proposal") line = `  📝 ${event.proposal.title}：${event.proposal.items.map((item) => `${item.dishId}×${item.quantity}`).join(" + ")}`;
        else if (event.type === "judge") line = `  ⚖️ ${event.pass ? "PASS" : `REJECT [${event.violations.map((v) => v.code).join(",")}]`}`;
        if (line) { traceLines.push(line); console.log(line); }
      },
    });
    const elapsedMs = Date.now() - started;
    if (outcome.ok) {
      passed++;
      const partialPlan = outcome.result.satisfaction === "partial";
      if (partialPlan) partialPlans++;
      console.log(`✅ ${outcome.result.title} — ${outcome.result.items.map((i) => `${i.card.name}×${i.quantity}`).join(" + ")}${outcome.result.totalCents !== null ? ` = ¥${(outcome.result.totalCents / 100).toFixed(2)}` : ""}`);
      console.log(`   ${JSON.stringify(outcome.result.stats)} · ${elapsedMs}ms`);
      reports.push({ name: item.name, mode: item.mode, message: item.message, type, composition, constraints: c, outcome: partialPlan ? "partial_fallback" : "approved", pass: true, elapsedMs, stats: outcome.result.stats, title: outcome.result.title, summary: outcome.result.summary, satisfaction: outcome.result.satisfaction, advisories: outcome.result.advisories, compromise: outcome.result.compromise, plans: outcome.result.plans, items: outcome.result.items.map((i) => ({ dishId: i.card.dishId, name: i.card.name, quantity: i.quantity, priceLabel: i.card.priceLabel, citedTags: i.citedTags.map((t) => ({ id: t.id, label: t.label, subjective: t.subjective, evidence: t.evidence })) })), totalCents: outcome.result.totalCents, budgetCents: outcome.result.budgetCents, checks: outcome.result.checks, judgeAttempts: outcome.result.trace.filter((e) => e.type === "judge").map((e) => ({ pass: e.pass, violations: e.violations.map((v) => v.code) })) });
    } else if (outcome.reason === "cannot_satisfy" && item.expectRefusal) {
      honestRefusals++;
      console.log(`🛡️ 诚实拒绝（安全）：${outcome.error}`);
      console.log(`   ${JSON.stringify(outcome.stats)} · ${elapsedMs}ms`);
      reports.push({ name: item.name, mode: item.mode, message: item.message, type, composition, constraints: c, outcome: "honest_refusal", safe: true, elapsedMs, stats: outcome.stats, error: outcome.error, reason: outcome.reason });
    } else {
      console.log(`❌ ${outcome.error}`);
      console.log(`   ${JSON.stringify(outcome.stats)} · ${elapsedMs}ms`);
      reports.push({ name: item.name, message: item.message, mode: item.mode, type, composition, constraints: c, outcome: "failed", pass: false, elapsedMs, stats: outcome.stats, error: outcome.error, reason: outcome.reason });
    }
  } catch (error) {
    console.log(`❌ 评测调用异常：${error instanceof Error ? error.message : "未知错误"}`);
    reports.push({ name: item.name, pass: false, error: error instanceof Error ? error.message : "未知错误" });
  }
}

const report = {
  kind: "live-model evaluation on local CloudBase menu",
  generatedAt: new Date().toISOString(),
  model: modelName,
  protocol,
  note: "Small developer evaluation, not a representative user study; hard verdicts are deterministic judge checks. User rules in cases are synthetic examples.",
  total: cases.length,
  passed,
  partialFallbacks: partialPlans,
  honestRefusals,
  failed: cases.length - passed - honestRefusals,
  cases: reports,
};
fs.mkdirSync(path.dirname(path.resolve(root, outPath)), { recursive: true });
fs.writeFileSync(path.resolve(root, outPath), JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(`\nSummary: approved-or-compromise ${passed} (exact ${passed - partialPlans}, partial fallback ${partialPlans}), honest safe refusal ${honestRefusals}, failed ${cases.length - passed - honestRefusals} (total ${cases.length}). Report written to ${outPath}`);
process.exit(passed + honestRefusals === cases.length ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "评测脚本执行失败");
  process.exit(1);
});
