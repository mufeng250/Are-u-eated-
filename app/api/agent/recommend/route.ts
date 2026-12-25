import { NextResponse } from "next/server";
import { requireUser } from "@/lib/user-auth";
import { requirePersonalAi } from "@/lib/ai-settings";
import { sameOrigin, rateLimit } from "@/lib/auth";
import { apiError, AppError } from "@/lib/errors";
import { getMenu, dbConfigured } from "@/lib/db";
import { sampleMenu } from "@/lib/sample-menu";
import { withSpiceEvidence } from "@/lib/spice";
import { constraintsSchema, defaultConstraints, type Constraints } from "@/lib/types";
import { parseLocal, mergeExtracted } from "@/lib/engine";
import { detectExcludedFoods, detectMealIntent, detectStore } from "@/lib/intent";
import { feedbackSummaries } from "@/lib/feedback";
import { aiJson } from "@/lib/ai";
import { loadPersonal } from "@/lib/personalization";
import { rankPersonal, personalReason } from "@/lib/personalization-engine";
import { buildEvidenceCards } from "@/lib/knowledge/cards";
import { runMealAgent } from "@/lib/agent/loop";
import { createAgentModel } from "@/lib/agent/model";
import { AGENT_EXTRACT_PROMPT } from "@/lib/agent/prompts";
import { agentRequestSchema, type AgentTraceEvent, type ModelCall } from "@/lib/agent/types";

export const maxDuration = 180;

async function extractConstraints(message: string, base: Constraints, model: ModelCall, signal?: AbortSignal): Promise<Constraints> {
  const raw = await model(AGENT_EXTRACT_PROMPT, JSON.stringify({ message }), signal);
  const parsed = constraintsSchema.safeParse(raw);
  if (!parsed.success) throw new AppError(502, "AI 未能正确理解需求，请换个说法或重试。");
  return mergeExtracted(base, parsed.data);
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    if (Number(request.headers.get("content-length") || 0) > 24000) throw new AppError(413, "输入内容过长。");
    const user = await requireUser();
    rateLimit(`agent-recommend:${user.id}`, 12);
    const personalAi = await requirePersonalAi(user.id);
    const input = agentRequestSchema.parse(await request.json());
    const wantsStream = request.headers.get("accept")?.includes("text/event-stream");

    // Multi-step planning gets a longer per-call budget than single-shot ranking,
    // one retry for transient stream/timeout hiccups, and still honors cancellation.
    const model: ModelCall = createAgentModel(personalAi, { timeoutMs: 55000, maxAttempts: 3 });

    async function execute(emit: (event: AgentTraceEvent) => void, signal?: AbortSignal) {
      emit({ seq: 0, type: "status", stage: "thinking", message: "AI 正在理解预算、口味、忌口与用餐方式…" });
      const base = parseLocal(input.message, input.constraints ?? defaultConstraints);
      base.exclude = [...new Set([...base.exclude, ...detectExcludedFoods(input.message)])].slice(0, 15);
      const constraints = await extractConstraints(input.message, base, model, signal);

      const menu = (dbConfigured() ? await getMenu(input.mode) : input.mode === "demo" ? sampleMenu : []).map(withSpiceEvidence);
      if (!menu.length) throw new AppError(503, input.mode === "demo" ? "云端尚无网络示例菜单，请先由维护者初始化。" : "真实校园菜单尚未就绪，可以先体验示例模式。");

      const namedStores = [...new Set(menu.map((dish) => (dish.location || "").split(/[·｜|]/).at(-1)?.trim()).filter((name): name is string => !!name))];
      if (/取消指定店家|不限店家|不限定店|换一家店/.test(input.message)) constraints.store = null;
      else {
        const namedStore = detectStore(input.message, namedStores);
        if (namedStore) constraints.store = namedStore;
      }
      if (constraints.budget === null) throw new AppError(422, "先说说这一餐的预算吧，例如「20元以内」，AI 才能帮你规划。");

      const mealIntent = detectMealIntent(input.message);
      const recommendationType = mealIntent.bundle ? "bundle" : input.recommendationType;
      const composition = mealIntent.composition ?? input.composition;

      const feedbackByDish = await feedbackSummaries(menu.map((dish) => dish.id)).catch(() => ({}));
      const cards = buildEvidenceCards(menu, { mode: input.mode, feedbackByDish });
      const personal = await loadPersonal(user.id, menu, input.mode).catch(() => undefined);
      const personalHints = personal?.profile
        ? rankPersonal(menu, personal.profile, input.mode)
            .slice(0, 24)
            .map((dish) => ({ dishId: dish.id, name: dish.name, reason: personalReason(dish, personal.profile, input.mode) || "" }))
            .filter((row) => row.reason)
            .slice(0, 8)
        : [];

      return runMealAgent({
        menu,
        cards,
        mode: input.mode,
        message: input.message,
        recommendationType,
        fulfillment: input.fulfillment,
        composition,
        constraints,
        userRules: input.rules,
        personalHints,
        model,
        signal,
        onTrace: emit,
      });
    }

    if (!wantsStream) {
      const outcome = await execute(() => {});
      if (!outcome.ok) throw new AppError(422, outcome.error);
      return NextResponse.json(outcome.result, { headers: { "Cache-Control": "no-store" } });
    }

    const abort = new AbortController();
    const abortRequest = () => abort.abort(request.signal.reason);
    request.signal.addEventListener("abort", abortRequest, { once: true });
    if (request.signal.aborted) abortRequest();
    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          if (!closed && !abort.signal.aborted) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        const heartbeat = setInterval(() => {
          if (!closed && !abort.signal.aborted) controller.enqueue(encoder.encode(": keep-alive\n\n"));
        }, 10000);
        try {
          const outcome = await execute((event) => send("trace", event), abort.signal);
          if (outcome.ok) send("result", outcome.result);
          else send("error", { status: 422, message: outcome.error });
        } catch (error) {
          if (!abort.signal.aborted) {
            if (error instanceof AppError) send("error", { status: error.status, message: error.message });
            else {
              console.error("[campus-bites:agent]", error instanceof Error ? error.name : "UnknownError");
              send("error", { status: 502, message: "AI 暂时不可用或连接失败，请稍后重试。" });
            }
          }
        } finally {
          clearInterval(heartbeat);
          request.signal.removeEventListener("abort", abortRequest);
          if (!closed) {
            closed = true;
            controller.close();
          }
        }
      },
      cancel() {
        closed = true;
        abort.abort(new DOMException("Cancelled", "AbortError"));
        request.signal.removeEventListener("abort", abortRequest);
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" },
    });
  } catch (error) {
    const response = apiError(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
