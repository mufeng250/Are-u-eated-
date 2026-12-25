import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "../lib/mcp/contract";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`MCP 检查失败：${message}`);
}

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "node_modules", "tsx", "dist", "cli.mjs"), path.join(root, "mcp", "server.ts")],
    cwd: root,
    stderr: "inherit",
  });
  const client = new Client({ name: "campus-bites-mcp-check", version: MCP_SERVER_VERSION }, { capabilities: {} });
  await client.connect(transport);
  try {
    const server = client.getServerVersion();
    expect(server?.name === MCP_SERVER_NAME && server?.version === MCP_SERVER_VERSION, `服务器身份异常：${JSON.stringify(server)}`);
    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    expect(JSON.stringify(names) === JSON.stringify(["get_dish", "list_canteens", "list_tags", "search_dishes"]), `tools/list 不符：${names.join(",")}`);
    for (const tool of listed.tools) {
      expect(tool.annotations?.readOnlyHint === true, `${tool.name} 未标注 readOnlyHint`);
      expect(tool.inputSchema?.type === "object", `${tool.name} 缺少对象型 inputSchema`);
    }

    const canteens = await client.callTool({ name: "list_canteens", arguments: { mode: "live" } });
    const canteenData = canteens.structuredContent as any;
    expect(!canteens.isError && canteenData?.mode === "live" && canteenData.totalDishes > 0, "list_canteens 未返回 live 菜单");
    expect(canteenData.canteens.some((c: any) => c.name === "本部南区") && canteenData.canteens.some((c: any) => c.name === "本部北区"), "live 食堂列表缺少南区或北区");
    expect((canteens.content as any[])?.some((block: any) => block.type === "text" && JSON.parse(block.text).totalDishes === canteenData.totalDishes), "text 内容与 structuredContent 不一致");

    const tags = await client.callTool({ name: "list_tags", arguments: { mode: "live", kind: "spice" } });
    const tagsData = tags.structuredContent as any;
    expect(!tags.isError && tagsData.tags.some((tag: any) => tag.id === "spice:none"), "list_tags 缺少 spice:none");

    const search = await client.callTool({ name: "search_dishes", arguments: { mode: "live", tags: ["spice:none"], limit: 3 } });
    const searchData = search.structuredContent as any;
    expect(!search.isError && searchData.returned === 3 && searchData.items.length === 3, "search_dishes 未返回3张卡");
    expect(searchData.items.every((row: any) => row.dish.tags.some((tag: any) => tag.id === "spice:none")), "search_dishes 返回了不满足 spice:none 的卡");
    const first = searchData.items[0].dish;

    const detail = await client.callTool({ name: "get_dish", arguments: { mode: "live", dishId: first.dishId } });
    const detailData = detail.structuredContent as any;
    expect(!detail.isError && detailData.dish.name === first.name && detailData.dish.dishId === first.dishId, "get_dish 与搜索结果不一致");
    expect(typeof detailData.dish.text === "string" && detailData.dish.provenance && Array.isArray(detailData.dish.warnings), "get_dish 缺少证据/来源/警告字段");
    expect(!("searchText" in detailData.dish), "get_dish 不应泄露内部 searchText");

    const missing = await client.callTool({ name: "get_dish", arguments: { mode: "live", dishId: "made-up-dish-id" } });
    expect(missing.isError === true && String((missing.content as any[])[0]?.text).includes("没有 dishId"), "不存在 dishId 应返回明确 isError");

    console.log(JSON.stringify({
      ok: true,
      protocol: { server: server?.name, version: server?.version, tools: names },
      live: { totalDishes: canteenData.totalDishes, canteens: canteenData.canteens, firstSearch: { dishId: first.dishId, name: first.name, price: first.price, canteen: first.canteen, warnings: first.warnings }, detailKeys: Object.keys(detailData.dish).length },
      negative: { inventedDishId: "isError=true" },
    }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
