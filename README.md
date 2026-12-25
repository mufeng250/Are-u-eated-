# 校园点餐 · 今天吃什么（v2 Agent MVP）

> **新版本独立分支：`v2-agent-mvp`。** 老版本原样保留在 `main`，本分支不会覆盖或重写老版本历史。
> 一个面向校园真实菜单的个性化点餐助手：从「AI 直接报菜名」升级为 **取证 → 规划 → 确定性核验 → 如实披露取舍** 的有界 Agent，并加入两阶段识图找菜、多方案卡片与本地只读 MCP 服务。

![首页空闲态：猜你喜欢](docs/home-idle-picks-optimized.png)

## 这个版本能做什么

- **有依据的 Agent 点餐**：模型先调用 `list_tags / search_menu / get_dish` 查真实菜单和证据卡，再提交确切方案或明示取舍的折中参考；最多 8 步、2 次修订，过程可在首页实时查看。
- **确定性法官**：价格、预算、组成、辣度、忌口/过敏、食堂/店铺、引用来源、套餐组成由程序逐项核验；AI 的自由描述不能冒充已核实事实。
- **折中必须说清楚**：任何 `partial` 方案都带 `reasons[]` 与 `differences[]`，逐项列出「原需求 / 当前方案 / 差别与影响」，不靠模型心情决定是否披露。
- **多方案套餐卡片**：优先 `ready_combo` 已核实现成套餐，其次 `same_store` 同店散件，最后才是 `cross_store` 跨店散件；AI 从真实候选中选优，程序逐套核验，通常给出 1–3 张方案卡。每套独立总价、窗口数、折中说明、整套加入购物车与取餐路线。
- **两阶段识图找菜（live）**：上传一张菜品图 → 视觉模型只提受控标签 → 确定性粗召回最多 16 道 → 把候选真实参考照拼成 Q/1..N 对照图做视觉精排 → 程序映射真实菜 ID。找不到相近、不是菜或多主体时诚实拒答，不硬推。
- **首页交互**：还没有实际工作时显示「猜你喜欢」；真正开始文字规划或识图后，同一位置永久切为「Agent 工作流」直到刷新/重进；提交后页面自动平滑滚到工作流。
- **加载优化**：空闲首页不预拉全量店铺目录；食堂下拉用 `meta=1` 轻量响应；猜你喜欢用 `next/image` 响应式缩略图。生产冷测总传输 **1230KB → 384KB（-68.8%）**。
- **本地只读 MCP Server**：官方 TypeScript SDK，stdio JSON-RPC 2.0，暴露 `list_canteens / list_tags / search_dishes / get_dish`，复用同一套证据卡与 BM25，不调用 AI、不写数据库、不泄露密钥。
- **旧版兼容**：`/classic` 保留旧版猜你喜欢/收藏/历史界面；`/agent` 仅兼容跳转到 `/`。

## 截图

| 折中强制披露 | 识图找菜 |
|---|---|
| ![折中披露](docs/agent-compromise-disclosure.png) | ![识图成功](docs/vision-search-found.png) |

![多方案方案级卡片](docs/agent-multi-plan-cards.png)

> 截图中的接口验证数据来自真实模型 smoke 或受控 UI 测试；真实用户泛化准确率仍需独立评测，详见已知限制。

## 技术栈

| 层 | 技术 |
|---|---|
| Web | Next.js 16.5.3（App Router / Route Handlers）、React 19.3.1、TypeScript 5.9.3、lucide-react |
| 校验 | Zod 3.25.x |
| 数据 | CloudBase PostgreSQL / @cloudbase/node-sdk；原始菜单只读，不因推荐写回核实字段 |
| 图像 | Sharp 0.34.x、next/image |
| AI | 用户自带个人 API（BYOK，chat/responses/auto）；服务端加密保存配置；支持文本与视觉模型 |
| 知识检索 | 结构化证据卡 + 标签 AND 过滤 + 中文 n-gram BM25；非向量 RAG |
| 测试 | Vitest 3.2.x、Playwright-core、真实模型评估脚本 |
| MCP | @modelcontextprotocol/sdk 1.32.3，独立 stdio 服务 |

## 架构总览

```text
浏览器（首页 AgentPlanner / 旧版 classic / 其他业务页）
        │ Next.js App Router
        ▼
/api/agent/recommend（JSON / SSE）      /api/vision/find-dish（multipart）
/api/menu?meta=1、/api/stores 等 REST
        │                                      │
        ▼                                      ▼
Agent Loop：列表/检索/详情工具          视觉两阶段：受控标签 → 粗召回16 → 接触表精排
+ 确定性套餐候选工厂（现成/同店/跨店）    + 程序阈值/编号映射/诚实拒答
+ 严格法官 / membership 法官
        │
        ▼
AgentResult.plans[1..3]（各自 satisfaction / compromise / checks）
        │
        ▼
方案级卡片 / 证据引用 / 取餐路线 / 整套加购

共享核心：lib/db.ts、lib/spice.ts、lib/knowledge/*（菜单→证据卡→检索）
外部依赖：CloudBase（真实菜单/反馈等） + 用户个人 AI API（BYOK）
本地开放接口：mcp/server.ts ── stdio JSON-RPC ── 外部 MCP Client
```

### 目录速查

| 路径 | 内容 |
|---|---|
| `components/agent-planner.tsx` | 正式首页客户端：约束表单、流式轨迹、折中/方案卡、生命周期与滚动 |
| `components/agent-workflow.tsx`、`lib/agent/workflow.ts` | 五阶段真实轨迹工作流可视化 |
| `components/agent-plan-cards.tsx` | 多方案大卡片、整套加购、逐套路线与折中表 |
| `components/dish-image-search.tsx` | 识图上传、进度、视觉初判标签、结果/拒答 |
| `components/personalized-picks.tsx` | 空闲态猜你喜欢（与 `/classic` 共用）；live 响应式缩略图 |
| `lib/agent/*` | 类型契约、证据工具、有界循环、严格/成员法官、折中披露、套餐候选工厂 |
| `lib/vision-search/*` | 受控标签 schema/prompts、确定性粗召回、Sharp 接触表与两阶段编排 |
| `lib/knowledge/*` | 菜单事实证据卡、标签、BM25 检索与词表 |
| `lib/mcp/*`、`mcp/server.ts` | 只读 MCP 契约/适配层与官方 SDK stdio Server |
| `app/api/*` | Agent SSE、识图、菜单/店铺、个人化、订单等 Route Handlers |
| `docs/*` | 各子系统详细技术记录、验收截图、真实模型报告 |
| `tests/*` | 43 个测试文件、368 项测试 |

## 快速开始

要求：Node.js **≥ 20.9**（本机验证为 v24.21.0）、npm。

```powershell
cd <项目目录>\campus-bites-personalized

# 1. 准备本地环境变量（仓库不包含真实密钥）
copy .env.example .env.local
# 按 .env.local 注释填写 CloudBase 配置、会话/管理密钥和服务端维护者 AI 配置

# 2. 安装依赖
npm ci

# 3. 启动本地开发服务（或直接双击 start-local.cmd）
npm run dev
```

打开 **http://127.0.0.1:3001/**。开发窗口保持打开；首次编译较慢属正常。

- 普通用户的质量规划/识图使用账号在「我的 API」里配置的个人模型，不用服务器共享密钥。
- **不要提交 `.env.local`**；仓库的 `.gitignore` 已忽略 `.env*`（仅保留 `.env.example`）。
- `next dev` 可能自动更新 `next-env.d.ts` / `AGENTS.md` 的生成块，这是 Next 16 的开发期行为。

### 生产构建

```powershell
npm run build
npm run start
```

若正在运行 `npm run dev`，建议先停掉再 build，避免两者同时操作 `.next` 目录。

## 关键设计

### 1. 证据卡与有界 Agent

- `getMenu(mode)` 读取真实菜单；`withSpiceEvidence` 根据菜名/现有证据给出**暂定**辣度标签，不改原始数据库。
- `buildEvidenceCards` 把每道菜转成可引用事实卡：价格、食堂档口、分类/套餐核实状态、辣度来源、配料核实、来源 provenance、warnings、tags/evidence。
- Agent 初始可规划池只做结构过滤（去掉加料选项、无价格项、未核实套餐/分类），**不会因配料未核实而预先清空候选**；语义约束由 AI 与法官处理。
- 工具：`list_tags`、`search_menu`（中文 n-gram BM25 + 标签 AND）、`get_dish`。
- 最终动作：`final`（确切单套/单品）、`final_plans`（套餐从真实候选里选多套）、`compromise`（明示取舍）、`cannot_satisfy`（确实无可用项，系统先提醒尝试折中）。
- 严格法官核验菜单事实、价格/预算、组成、辣度策略、食堂/店、忌口/过敏、引用依据；`compromise` 仅核菜单成员资格，偏离项作为 advisories 披露。

### 2. 折中披露 `AgentResult.compromise`

```ts
compromise: {
  reasons: string[];
  differences: { code: string; requirement: string; actual: string; difference: string }[];
} | null
```

`exact` 时为 `null`；`partial` 时必填，由 `buildCompromiseDisclosure` 根据原约束、组成、真实菜单、法官偏离项确定性生成。覆盖组成缺失、超预算、配料未核实、明确忌口冲突、辣度不符、食堂/店不符、分类/套餐/价格未知等；每条附技术码与三列表格。

真实样例：

- 预算 20 元、不辣、要主食+小吃+饮品 → 折中「三丝盖浇饭+酸梅汤 ¥15.5」：原需求配菜/小吃 1 份 → 当前 0 份；原因是预算/证据/可用菜品无法凑齐完整组成。
- 鸡蛋过敏 → 折中「孜然土豆饭+豆奶 ¥13.5」：已按菜名和可见材料保守避开可能含蛋的菜，但配料及交叉接触未核实，必须向窗口确认；不能宣传为医学级安全保证。

### 3. 多方案套餐：确定性候选 + AI 选优 + 逐套核验

优先级为**词典序**，不能因为跨店更便宜就越级：

| 档位 | 定义 | 说明 |
|---|---|---|
| `ready_combo` 现成套餐（首选） | 一个 `combo_verified` SKU 覆盖所需各类份数、预算内 | 可包含套餐自带赠项（如汉堡套餐含薯条），额外类别未被用户 exclude；judge 仅对这种已核实 SKU 放行赠项，散件多加仍拒绝 |
| `same_store` 同店散件（可以） | 全部来自严格同一真实店铺/窗口的现搭 | 不把同层其他店铺冒充同店 |
| `cross_store` 跨店散件（最差） | ≥2 个真实店铺 | 仅前排不足时补位；档内少窗口→少跨区域→价格 |

- `lib/agent/plan-candidates.ts` 复用旧版搭配引擎仅作结构枚举，输入改为新 Agent eligibleCards；语义约束不硬筛。
- AI 用 `final_plans` 返回最多 3 个候选 ID；候选外 ID 拒绝。prompt 候选带真实菜名/分类/辣度/价格/警告，避免模型看不到菜名只能靠低价猜。
- 每个候选逐套跑严格法官；AI 选的若只差 `INGREDIENTS_UNVERIFIED`，可成独立 `partial` 卡并各自披露，不冒充 exact。
- 自动补位只替换被法官拒绝的槽位，目标数量 = AI 实际选择的候选数（≤3），不会用便宜但不相关的菜强行填满；完全相同的菜品/数量组合去重。
- `AgentResult.plans[]` 为正式方案列表；旧顶层字段镜像 `plans[0]` 保持兼容。
- UI：每套自带档位徽章、exact/partial、总价、菜品行、折中表、证据/核验折叠；「整套加入」先重新拉完整菜单核对 ID/价格/分类，全部没变才整套加入；每套独立地图路线。

### 4. 两阶段识图找菜（仅 live）

```text
JPG/PNG/WebP ≤8MB
 → 认证 + 个人视觉 API 检查 + 每用户限流6
 → Sharp 按 EXIF 定向、长边≤1024、白底、JPEG q82（不落盘、不保存原图）
 → Stage1 受控视觉标签：isFood/isSingleDish、category、23细类、16食材类、9做法类、9颜色类、置信度、uncertain；禁止猜菜名/辣度/过敏原
 → 确定性加性粗召回：类别匹配 + 同类9倍 + 食材命中 + 做法命中；最多16道带真实参考照候选
 → Q + 1..N 接触表（4列180×150、Q徽标、编号；不告诉模型候选菜名）
 → Stage2 视觉精排：same_or_very_close≥0.65 / similar≥0.55 且 closeEnough=true
 → 程序映射编号到真实 dishId/名称/店铺/价格/图片，最多3张；越界/低置信丢弃
 → found 或 not_found：not_food / multiple_dishes / unclear_image / no_close_match（0卡）
```

接口：`POST /api/vision/find-dish`，`multipart/form-data`：`mode=live` + `image`；`runtime=nodejs`，`maxDuration=180`。模型必须支持图片输入并返回 JSON；图片会发送给用户个人配置的模型 API，UI 提示避免人脸/付款码等无关内容。

**数据现实与限制**：

- live 253 道中 246 道有独立参考照（约41MB）；7道无图不进视觉候选。demo 只有少量通用素材循环，识图入口在 demo 置灰。
- 参考照并非全部是成品特写，部分为后厨操作/菜单环境照，真实 smoke 中一张灶台火焰图被如实判 `not_food`。上线前应人工清理图库。
- 成功例为参考图查自己，验证全链路不等于实拍泛化准确率；未来需独立实拍正负样本评测与阈值校准。
- 视觉标签只是检索线索，不回写数据库核实字段。

### 5. 首页交互与性能

- **空闲/工作粘性**：`hasWorkedOnThisPage` 仅存 React 页面内存，不写 localStorage/sessionStorage/DB/URL。首次加载显示 `PersonalizedPicks`；真正开始文字规划（通过空文本/登录/API检查后）或开始识图即置 true，之后运行中、结果、停止、重置、换模式都保持 `AgentWorkflow`；刷新/重进才回到猜你喜欢。
- **提交滚动**：实际开始文字规划时 `scrollToWorkflowRequest++`，渲染完成后 `scrollIntoView({behavior: smooth, block:'start'})`；锚点 `scroll-margin-top:18px`；`prefers-reduced-motion` 时即时滚动；重复提交也会再次滚动。
- **加载优化（提交 `9ef9425`）**：
  - `CartProvider` 满/空购物车按需拉 `/api/stores`；仅在购物车有商品或 `/browse,/stores,/shop,/checkout` 需要目录时加载；
  - `/api/menu?meta=1` 只返回模式/状态/食堂名（curl 99B vs 完整约190KB）；首页食堂下拉使用它；
  - 猜你喜欢 live 图用 `next/image` 响应式缩略图（约384px宽），demo通用素材不优化；原图未改。
  - 冷缓存 Slow4G（1.6Mbps/150ms）+CPU4×，3次中位数：总传输 **1230→384KB（-68.8%）**；fetch **390→17KB（-95.6%）**；图片 **610→133KB（-78.2%）**；页面网络完成探测 wall **9.14→5.14s（-43.7%）**；JS 200→206KB；FCP/LCP（H1文字）约1128→1124ms 基本不变，CLS0。wall含固定探测等待，不是标准TTI；收益主要是冷缓存/慢网络的字节量与猜你喜欢缩略图。

详细性能方法和边界见 [docs/LOADING_OPTIMIZATION.md](docs/LOADING_OPTIMIZATION.md)。

## MCP Server（本地 stdio，只读）

这是标准 MCP 协议服务，不是把 `/api/agent/recommend` 改名字：

| 工具 | 入参 | 返回 |
|---|---|---|
| `list_canteens` | `mode?` live/demo | 食堂名、菜品数、总数 |
| `list_tags` | `mode?`, `kind?` | 可用标签 id/类别/数量/是否主观 |
| `search_dishes` | `mode?`, `query?≤80`, `tags?`, `excludeTags?`, `limit1..12` | BM25+标签命中的证据摘要、分数、匹配词/标签、说明 |
| `get_dish` | `dishId`, `mode?` | 完整证据卡（去内部searchText）；伪造ID明确 `isError` |

所有工具 `readOnlyHint:true`，不写数据库/购物车/订单/偏好、不调用AI、不返回密钥；成功返回 `content[type=text]` + `structuredContent`。未开放识图/规划/HTTP远程MCP/OAuth。

在 MCP Client 配置中直接 spawn `node`（**不要用 `npm run mcp` 作为客户端启动命令**，npm banner 会污染 stdio JSON-RPC）：

```json
{
  "mcpServers": {
    "campus-bites-menu": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "<项目目录>\\campus-bites-personalized\\node_modules\\tsx\\dist\\cli.mjs",
        "<项目目录>\\campus-bites-personalized\\mcp\\server.ts"
      ],
      "cwd": "<项目目录>\\campus-bites-personalized"
    }
  }
}
```

MCP是独立按需子进程，不占3001端口；自动在子进程中读取项目根 `.env.local` 的数据库配置。人工自检：`npm run mcp:check`。完整契约与证据见 [docs/MCP.md](docs/MCP.md)。

## 主要 API

| 方法与路径 | 说明 |
|---|---|
| `POST /api/agent/recommend` | 文字 Agent；JSON 或 SSE (`Accept:text/event-stream`)；返回 `plans[]`、trace、stats、checks、折中披露 |
| `POST /api/vision/find-dish` | 识图找菜 multipart；仅 live；需登录+个人视觉模型 |
| `GET /api/menu?mode=live&meta=1` | 轻量食堂元数据；不带 meta 返回完整菜单 |
| `GET /api/stores?mode=live` | 完整店铺目录；首页空购物车不再预拉 |
| `POST /api/personalized` 等 | 猜你喜欢与个性化业务，沿用原实现 |
| `mcp/server.ts` (stdio) | MCP `initialize / tools/list / tools/call` |

## 验证与质量

```powershell
npm run typecheck       # TypeScript 0 error
npm test                # Vitest 43 files / 368 tests（提交 e939f59 时）
npm run mcp:check       # 官方 MCP Client 真实 stdio 握手/列表/调用/负例
npm run agent:evaluate -- --out ..\..\_scratch\report.json 关键字   # 真实模型评估
```

已做过的关键验收：

- **控件有效性**：gpt-6-sol 真实模型 5 场景×3=15 次。食堂/不辣/仅主食辣 9/9 exact；鸡蛋过敏/忌口猪肉6次均为预期 partial且避开明显风险菜名、披露配料未核实。过程曾出现瞬态供应商/格式重试，最终按行为标准15/15，不掩盖波动。
- **折中披露**：真实预算冲突与鸡蛋过敏均返回程序生成的 reasons/differences；Playwright 验证桌面/手机布局、折叠明细、无溢出。
- **多方案**：真实 live「20元以内，不辣，想吃饭配一杯喝的」返回3套 exact 同店散件；「20以内，快餐西餐类」修复后首选 ¥13 已核实现成套餐「劲脆鸡腿堡+薯条+可乐」，第二套 ¥10 墨西哥鸡肉卷+可乐，共2套（AI判断只有2套合适，不强行补第三套）。
- **识图**：gpt-6-sol真实视觉两次调用，鸡肉卷参考图 Stage1 8.49s + Stage2 11.54s，总20.19s选对编号7；灶台火焰图27.6s如实 not_food。
- **性能**：见上；原图不变，优化前后测试方法一致。
- **Next安全升级**：16.4.2 → **16.5.3**（`c91a7fb`）；35路由生产构建成功、dev无安全交互提示；`npm audit` 中 next 已清除，其它既有依赖告警见下。
- **MCP**：官方 stdio Client 初始化身份 `campus-bites-menu@0.1.0`；4工具真实 live DB 调用/结构/错误全部通过。
- **浏览器/移动端**：Playwright 验证首页图片、browse16窗口、非空购物车、滚动、工作流粘性、方案卡整套加购、390px无横向溢出。

## 数据现实与已知限制

| 项目 | 当前事实 / 边界 |
|---|---|
| 配料核实 | live/demo `ingredients_verified`仍为0；过敏/忌口只是AI按菜名/可见材料的保守建议+风险披露，不是医学安全保证 |
| 辣度 | 菜名初标 provisional，人工未审；可能口味有偏差，不应当窗口确认。建议人工审查辣度标签表 |
| 现成套餐 | live仅1个已核实套餐（套餐5 ¥13）；18个名称带套餐大多组成未核实。因此Tier0命中稀少，多会同店散件；需人工维护更多 `combo_parts` |
| 参考照 | live246唯一但含后厨操作/菜单环境照；demo通用素材不能冒充真实比对。上线前清理图库 |
| 识图准确率 | 当前只是链路/自匹配smoke与保守阈值初值，无独立真实用户拍照集；不能宣传通用准确率 |
| AI供应商 | 可能出现超时、格式异常、配额波动；有限重试与新模型切换，费用由用户个人API承担；不同模型视觉能力不同 |
| 依赖审计 | Next漏洞已清除；`npm audit` 仍报告16项其他既有依赖告警（如dev-only vitest/vite/tinypool及cloudbase/exceljs/zod/sharp等），多项修复需跨大版本，未擅自全升 |
| MCP | 仅本地stdio只读4工具，无HTTP远程、OAuth、计费或写操作 |
| 旧接口 | `/classic` 与 `/api/recommend` 保留但不再作为新首页主路径；旧数据筛选逻辑不直接复用于新Agent |

## 文档索引

- [AGENT.md](docs/AGENT.md)：Agent架构、工具、法官、折中披露、生命周期与滚动验收
- [AGENT_MULTI_PLAN.md](docs/AGENT_MULTI_PLAN.md)：多方案规则、候选工厂、西餐套餐根因修复、真实模型输出
- [VISION_SEARCH.md](docs/VISION_SEARCH.md)：识图两阶段、数据质量、隐私与限制
- [LOADING_OPTIMIZATION.md](docs/LOADING_OPTIMIZATION.md)：性能实验方法、三项优化、前后数据与边界
- [NEXT_UPGRADE.md](docs/NEXT_UPGRADE.md)：Next安全升级、备份、审计与回滚
- [MCP.md](docs/MCP.md)：MCP工具契约、stdio配置、实测与边界
- [吃了吗项目更新笔记_2026-12-25.docx](docs/吃了吗项目更新笔记_2026-12-25.docx)：29页Word版更新笔记（架构图/截图/接口/验收/路线图）
- `docs/agent-control-trials.*`、`docs/agent-multi-plan-example.json`、`docs/agent-combo-priority-example.json`、`docs/vision-search-real-example.json`：历史/真实验收证据

## 老版本保护与分支说明

- **`main`**：2026-12-24 的原版网站仓库基线（`74d6e33`），原封不动保留；旧README和旧实现仍在 `main`。
- **`v2-agent-mvp`**：本新版本独立发布分支，包含 Agent/RAG、折中披露、多方案卡片、识图、首页交互、性能优化、Next安全升级与MCP。它是新的无父提交发布快照，不要求与`main`快进合并，也不改写`main`。
- 本地开发分支 `feat/rag-agent-mvp` 保留完整分步提交历史；原始 `master`/省赛基线未改。定期用 `git bundle` 在仓库外备份。
