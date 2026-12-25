import { safeAiFetch } from "./safe-ai-http";
import { AppError } from "./errors";
export type Protocol = "auto" | "chat" | "responses";
export type AiConfig = {
  personal?: boolean;
  base: string;
  key: string;
  model: string;
  protocol: Protocol;
};
type Budget = { remaining: number };
export function aiConfigured(vision = false) {
  return vision
    ? !!(
        (process.env.AI_VISION_API_KEY || process.env.AI_API_KEY) &&
        process.env.AI_VISION_MODEL
      )
    : !!(process.env.AI_API_KEY && process.env.AI_TEXT_MODEL);
}
function config(vision: boolean): AiConfig {
  return {
    base:
      (vision
        ? process.env.AI_VISION_BASE_URL || process.env.AI_BASE_URL
        : process.env.AI_BASE_URL) || "https://botcf.com/v1",
    key:
      (vision
        ? process.env.AI_VISION_API_KEY || process.env.AI_API_KEY
        : process.env.AI_API_KEY) || "",
    model:
      (vision ? process.env.AI_VISION_MODEL : process.env.AI_TEXT_MODEL) || "",
    protocol: ((vision
      ? process.env.AI_VISION_PROTOCOL
      : process.env.AI_TEXT_PROTOCOL) || "auto") as Protocol,
  };
}
export async function discoverModels() {
  const c = config(false);
  if (!c.key) throw new AppError(503, "AI 密钥尚未配置。");
  let response: Response;
  try {
    response = await fetch(`${c.base.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${c.key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new AppError(504, "模型列表连接超时，请检查网络或中转站地址。");
  }
  if (!response.ok)
    throw new AppError(
      response.status === 401 ? 401 : 502,
      response.status === 401
        ? "中转站鉴权失败，请检查令牌是否有效。"
        : "无法读取令牌可用模型，请检查权限或服务状态。",
    );
  const body = await response.json();
  if (!Array.isArray(body.data)) throw new AppError(502, "模型列表格式异常。");
  return body.data.flatMap((row: { id?: unknown }) =>
    typeof row.id === "string" ? [row.id] : [],
  ) as string[];
}
export function responseText(body: unknown): string {
  const data = body as {
    output_text?: string;
    output?: { content?: { type?: string; text?: string }[] }[];
    choices?: { message?: { content?: string | { text?: string }[] } }[];
  };
  const chat = data.choices?.[0]?.message?.content;
  if (typeof chat === "string") return chat;
  if (Array.isArray(chat)) return chat.map((x) => x.text || "").join("");
  if (data.output_text) return data.output_text;
  return (
    data.output
      ?.flatMap((x) => x.content || [])
      .map((x) => x.text || "")
      .join("") || ""
  );
}

/**
 * Parse the JSON object/array requested from a model. Some OpenAI-compatible
 * providers occasionally duplicate the completed text or wrap it in a code
 * fence; direct JSON.parse then sees two concatenated objects. We still reject
 * anything that is not a complete, balanced JSON value — we only tolerate text
 * before/after one, or a duplicated trailing copy of the same response.
 */
export function parseJsonContent(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    // fall through to balanced-value extraction
  }
  for (let start = 0; start < cleaned.length; start++) {
    if (cleaned[start] !== "{" && cleaned[start] !== "[") continue;
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    for (let index = start; index < cleaned.length; index++) {
      const ch = cleaned[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === "{") stack.push("}");
      else if (ch === "[") stack.push("]");
      else if (ch === "}" || ch === "]") {
        if (stack.pop() !== ch) break;
        if (stack.length === 0) {
          try {
            return JSON.parse(cleaned.slice(start, index + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new SyntaxError("Model response did not contain a complete JSON value.");
}
async function generate(
  c: AiConfig,
  system: string,
  user: string,
  image?: string,
  budget?: Budget,
  maxTokens = 1600,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<{ value: unknown; protocol: "chat" | "responses" }> {
  if (!c.key || !c.model)
    throw new AppError(
      503,
      image
        ? "图片识别模型尚未配置，可先手动录入。"
        : "AI 推荐尚未配置，请先运行本地 AI 检查。",
    );
  const protocols: ("chat" | "responses")[] =
    c.protocol === "auto" ? ["chat", "responses"] : [c.protocol];
  for (let index = 0; index < protocols.length; index++) {
    if (budget && budget.remaining <= 0)
      throw new AppError(
        429,
        "本次最多六次模型测试已用完，请按检测报告调整配置。",
      );
    const protocol = protocols[index];
    const payload =
      protocol === "chat"
        ? {
            model: c.model,
            max_tokens: maxTokens,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: system },
              {
                role: "user",
                content: image
                  ? [
                      { type: "text", text: user },
                      { type: "image_url", image_url: { url: image } },
                    ]
                  : user,
              },
            ],
          }
        : {
            model: c.model,
            max_output_tokens: maxTokens,
            stream: true,
            text: { format: { type: "json_object" } },
            input: [
              { role: "system", content: system },
              {
                role: "user",
                content: image
                  ? [
                      { type: "input_text", text: user },
                      { type: "input_image", image_url: image },
                    ]
                  : user,
              },
            ],
          };
    if (budget && /^(gpt-5|.*codex)/.test(c.model))
      Object.assign(
        payload,
        protocol === "chat"
          ? { reasoning_effort: "low" }
          : { reasoning: { effort: "low" } },
      );
    let response: Response;
    try {
      if (budget) budget.remaining--;
      response = await (c.personal?safeAiFetch:fetch)(
        `${c.base.replace(/\/$/, "")}/${protocol === "chat" ? "chat/completions" : "responses"}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${c.key}`,
          },
          body: JSON.stringify(payload),
          cache: "no-store",
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs ?? (image ? 45000 : 25000))]) : AbortSignal.timeout(timeoutMs ?? (image ? 45000 : 25000)),
        },
      );
    } catch (error) {
      if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
      if(c.personal&&error instanceof AppError)throw error;
      throw new AppError(504, "AI 响应超时或连接失败，请重试。");
    }
    if (!response.ok) {
      if (
        index + 1 < protocols.length &&
        [400, 404, 405, 415, 422, 501].includes(response.status)
      )
        continue;
      if(c.personal){throw new AppError([401,402,403,429].includes(response.status)?response.status:502,response.status===401?"个人API鉴权失败，请检查密钥和平台。":response.status===402?"个人API额度或账户余额不足。":response.status===403?"个人API无权访问该模型，请检查权限。":response.status===429?"个人API限流或额度不足，请稍后重试。":"个人API模型或协议不可用，请修改配置或测试连接。");}
      throw new AppError(
        response.status === 401 ? 401 : response.status === 429 ? 429 : 502,
        response.status === 401
          ? "中转站鉴权失败，请检查令牌。"
          : response.status === 429
            ? "AI 服务限流或额度不足，请检查中转站。"
            : "AI 模型或协议不可用，请运行连接检查。",
      );
    }
    try {
      let body: unknown;
      const text = await response.text();
      if (text.length > 2000000) throw new Error();
      if (
        response.headers.get("content-type")?.includes("text/event-stream") ||
        /^data:/m.test(text)
      ) {
        let completed: unknown;
        let deltas = "";
        const types: string[] = [];
        for (const line of text.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === "[DONE]") continue;
          const event = JSON.parse(raw);
          types.push(String(event.type || event.object || "unknown"));
          if (event.type === "response.completed") completed = event.response;
          if (event.type === "response.incomplete")
            throw new AppError(502, "模型输出未完成，请提高输出上限。");
          if (event.type === "response.output_text.delta")
            deltas += event.delta || "";
          if (event.type === "response.output_text.done" && !deltas)
            deltas = event.text || "";
          if (event.choices?.[0]?.delta?.content)
            deltas += event.choices[0].delta.content;
          if (event.type === "response.failed" || event.type === "error")
            throw new AppError(
              502,
              "上游模型返回失败事件，请检查令牌分组及模型。",
            );
        }
        if (!c.personal && process.env.AI_DIAGNOSTICS === "1")
          console.log(
            JSON.stringify({
              protocol,
              contentType: response.headers.get("content-type"),
              eventTypes: [...new Set(types)],
              textLength: deltas.length,
              hasCompleted: !!completed,
            }),
          );
        body = completed || { output_text: deltas };
      } else {
        body = JSON.parse(text);
        if (!c.personal && process.env.AI_DIAGNOSTICS === "1")
          console.log(
            JSON.stringify({
              protocol,
              contentType: response.headers.get("content-type"),
              keys: Object.keys(body as object),
            }),
          );
      }
      const content = responseText(body)
        .trim()
        .replace(/^```(?:json)?\s*/, "")
        .replace(/\s*```$/, "");
      return { value: parseJsonContent(content), protocol };
    } catch (error) {
      if (signal?.aborted) throw signal.reason || new DOMException("Aborted", "AbortError");
      if (error instanceof AppError) throw error;
      throw new AppError(502, "AI 返回格式异常或未完成，请重试。");
    }
  }
  throw new AppError(502, "AI 协议不可用。");
}
export async function aiJson(system: string, user: string, image?: string, signal?: AbortSignal, override?: AiConfig, timeoutMs?: number) {
  return (
    await generate(
      override || config(!!image),
      system,
      user,
      image,
      undefined,
      image ? 6000 : 4096,
      signal,
      timeoutMs,
    )
  ).value;
}
export async function checkAi(image: string, visionOnly = false) {
  const models = await discoverModels();
  const priority = ["gpt-5.6", "claude-opus-4-8", "gemini-3.1-pro"];
  const configured = [
    process.env.AI_TEXT_MODEL,
    process.env.AI_VISION_MODEL,
  ].filter((x): x is string => !!x);
  const candidates = [...new Set([...configured, ...priority])].filter((x) =>
    models.includes(x),
  );
  const budget = { remaining: 6 };
  const checks: {
    model: string;
    capability: string;
    ok: boolean;
    message: string;
  }[] = [];
  let textChoice: { model: string; protocol: string } | null =
      visionOnly && aiConfigured()
        ? { model: config(false).model, protocol: config(false).protocol }
        : null,
    visionChoice: { model: string; protocol: string } | null = null;
  for (const capability of (visionOnly ? ["vision"] : ["text", "vision"]) as (
    "text" | "vision"
  )[]) {
    for (const model of candidates) {
      if (!budget.remaining) break;
      try {
        const result = await generate(
          { ...config(capability === "vision"), model },
          "你是接口测试器。只返回 JSON，不解释。",
          capability === "text"
            ? '返回 {"ok":true}。'
            : '读取图中的四位数字，以 JSON {"code":"数字"} 返回。',
          capability === "vision" ? image : undefined,
          budget,
          1024,
        );
        const value = result.value as { ok?: boolean; code?: string };
        if (capability === "text" ? value.ok !== true : value.code !== "4827")
          throw new AppError(502, "模型未通过内容校验。");
        const choice = { model, protocol: result.protocol };
        if (capability === "text") textChoice = choice;
        else visionChoice = choice;
        checks.push({
          model,
          capability,
          ok: true,
          message: "通过实际内容校验",
        });
        break;
      } catch (error) {
        checks.push({
          model,
          capability,
          ok: false,
          message: error instanceof AppError ? error.message : "模型测试失败",
        });
      }
    }
  }
  return {
    text: textChoice,
    vision: visionChoice,
    models: models.filter(
      (x) => priority.includes(x) || configured.includes(x),
    ),
    availableCount: models.length,
    requests: 6 - budget.remaining,
    checks,
    message: candidates.length
      ? "只选择已通过内容校验的模型。"
      : "这枚令牌没有列出优先模型。请将 AI_TEXT_MODEL / AI_VISION_MODEL 设为令牌实际可用的模型后再检查。",
  };
}

export async function testPersonalAi(c:AiConfig,signal?:AbortSignal){
  const result=await generate({...c,personal:true},"你是连接测试器。只返回JSON。",'返回 {"ok":true}。',undefined,{remaining:2},1024,signal);
  if(!result.value||typeof result.value!=="object"||(result.value as {ok?:unknown}).ok!==true)throw new AppError(502,"个人API未通过结构化内容测试，请检查模型或协议。");
  return {protocol:result.protocol};
}
