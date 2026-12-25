import { describe, expect, it } from "vitest";
import { parseJsonContent } from "@/lib/ai";

describe("tolerant JSON extraction for structured model actions", () => {
  it("parses normal JSON and fenced JSON as before", () => {
    expect(parseJsonContent('{"action":"final"}')).toEqual({ action: "final" });
    expect(parseJsonContent('```json\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] });
  });
  it("recovers the first complete object when a provider duplicates the completed text", () => {
    const once = '{"action":"search_menu","note":"先找主食","arguments":{"keywords":["顶饱"],"tags":["category:main"]}}';
    expect(parseJsonContent(once + once)).toEqual(JSON.parse(once));
  });
  it("recovers JSON surrounded by harmless preamble/trailing prose", () => {
    expect(parseJsonContent('这是结果：{"ok":true} 完毕')).toEqual({ ok: true });
  });
  it("handles braces and escaped quotes inside strings", () => {
    expect(parseJsonContent('{"note":"带 } 和 \\" 的说明","action":"list_tags"}')).toEqual({ note: '带 } 和 " 的说明', action: "list_tags" });
  });
  it("still rejects truncated or non-JSON text", () => {
    expect(() => parseJsonContent('{"action":"final","proposal":')).toThrow();
    expect(() => parseJsonContent("我不知道怎么回答")).toThrow();
  });
});
