import { afterEach, describe, it, expect, vi } from "vitest";
import { aiJson, checkAi, discoverModels, responseText } from "../lib/ai";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
function setup() {
  vi.stubEnv("AI_API_KEY", "test");
  vi.stubEnv("AI_TEXT_MODEL", "gpt-5.6");
  vi.stubEnv("AI_BASE_URL", "https://ai.test/v1");
  vi.stubEnv("AI_TEXT_PROTOCOL", "auto");
  vi.stubEnv("AI_VISION_BASE_URL", "https://ai.test/v1");
  vi.stubEnv("AI_VISION_API_KEY", "test");
  vi.stubEnv("AI_VISION_MODEL", "gpt-5.6");
  vi.stubEnv("AI_VISION_PROTOCOL", "auto");
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
describe("BotCF 协议与能力检查", () => {
  it("解析 Chat、Responses JSON和内容数组", () => {
    expect(
      responseText({
        choices: [{ message: { content: [{ text: '{"ok":true}' }] } }],
      }),
    ).toBe('{"ok":true}');
    expect(
      responseText({
        output: [{ content: [{ type: "output_text", text: '{"ok":true}' }] }],
      }),
    ).toBe('{"ok":true}');
  });
  it("Chat协议不支持时切换 Responses 并读取 SSE", async () => {
    setup();
    const response = {
      output: [{ content: [{ type: "output_text", text: '{"ok":true}' }] }],
    };
    const mock = vi
      .fn()
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(
        new Response(
          "event: response.completed\ndata: " +
            JSON.stringify({ type: "response.completed", response }) +
            "\n\ndata: [DONE]\n",
          { headers: { "Content-Type": "text/event-stream" } },
        ),
      );
    vi.stubGlobal("fetch", mock);
    expect(await aiJson("JSON", "test")).toEqual({ ok: true });
    expect(mock.mock.calls[1][0]).toContain("/responses");
  });
  it("中转站返回未标注SSE类型的流也能识别", async () => {
    setup();
    vi.stubEnv("AI_TEXT_PROTOCOL", "responses");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            "data: " +
              JSON.stringify({
                type: "response.output_text.done",
                text: '{"ok":true}',
              }) +
              "\n\ndata: [DONE]",
          ),
        ),
    );
    expect(await aiJson("JSON", "test")).toEqual({ ok: true });
  });
  it("鉴权错误不能偷偷换协议或假装成功", async () => {
    setup();
    const mock = vi.fn().mockResolvedValue(json({ error: "private" }, 401));
    vi.stubGlobal("fetch", mock);
    await expect(aiJson("", "")).rejects.toThrow("鉴权失败");
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("能力检测最多发六次生成请求，不把失败模型记为通过", async () => {
    setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/models")
          ? json({
              data: ["gpt-5.6", "claude-opus-4-8", "gemini-3.1-pro"].map(
                (id) => ({ id }),
              ),
            })
          : json({}, 404),
      ),
    );
    const result = await checkAi("data:image/png;base64,test");
    expect(result.requests).toBe(6);
    expect(result.text).toBeNull();
    expect(result.vision).toBeNull();
  });
  it("读模型列表只返回ID，不回显凭据", async () => {
    setup();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          json({ data: [{ id: "gpt-5.6" }, { unknown: "x" }] }),
        ),
    );
    expect(await discoverModels()).toEqual(["gpt-5.6"]);
  });
});
