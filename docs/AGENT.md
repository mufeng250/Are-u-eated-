# 国赛实验分支：RAG 证据卡 + 受控 Agent + 确定性法官（v0.1）

## v2-agent-mvp 修复说明

本次检查基于 GitHub 的 `a6aec39`。下文的实验数据记录了修复前的行为。当前实现有几项变化。

- 折中方案仍可注明超预算、缺少份数、辣度差异或配料未知。菜名或已列食材与明确限制冲突、缺价、食堂不符、缺少指定窗口、未核实套餐或数量越界的方案会退回重选。文字匹配无法识别全部食材、做法或交叉接触。
- 手选辣度优先。文字和控件都给出预算时，采用较低上限。单品逐道比较预算，套餐按整套计算。
- 指定套餐窗口时至少有一项来自该窗口。跨食堂的同名窗口分别结算。补位仅填被拒的名额，已接受的折中方案也占名额。
- 本地历史菜单仅对照 `menu-audit.json` 中来源、时间、窗口、菜名和分类匹配的已校对单品启用套餐分类。数据库和配料状态不变。
- 识图跳过损坏的参考照片后重新编号。整套加购前会重新核对价格、窗口、分类及套餐组成。
- 当前账号从推荐进入详情再返回时可恢复结果与输入，刷新后清除。收藏和历史沿用经典页。

运行 `npm run typecheck`、`npm test` 和 `npm run build` 检查项目。生产构建后，在装有 Chrome 的电脑上运行 `node scripts/agent-review-browser.cjs` 可检查取消重试、详情返回、加购及移动端布局。该脚本使用本地示例菜单、模拟登录和模型响应，临时占用本机 3038 端口，适用于未配置云端数据库的独立测试目录。

## 原始实验记录

> 分支：`feat/rag-agent-mvp`（`master` 仍是省赛最终版基线，未改动）。
> **当前状态（2026-12-24 深夜）：已升级为正式首页 `/`。** 保留原首页 hero/输入框/侧边栏视觉格式，`/agent` 仅兼容跳转 `/`，旧版推荐/收藏/历史保留 `/classic`。最新首页与工作流可视化见第 11 节；下文第 1–6 节保留为实验开发期设计记录，其中“实验入口 / 先硬筛成合规池”等描述已被第 9–11 节的后续调整更新。
> 实验期入口（历史）：`/agent`；接口：`POST /api/agent/recommend`。
> 定位：这是**初版纵切**，先证明“AI 自己决定下一步 + 证据检索 + 法官打回修订”能真实跑通；不是把原来的固定流程改个名字。

## 1. 和原推荐流程的本质区别

| | 原 `/api/recommend`（保留不动） | 新 `/api/agent/recommend`（实验） |
|---|---|---|
| AI 角色 | 需求抽取一次 + 从后端已排好的候选里挑 ID | 多步循环：自己决定 `list_tags` / `search_menu` / `get_dish` / `final` / `cannot_satisfy` |
| 菜单怎么来 | 后端固定 `filterMenu → rankPersonal → planBundles` | 硬约束先过滤成合规池；AI 自己选标签/关键词去检索证据卡，可看详情、换条件 |
| 被判定非法后 | 直接向用户报错 | 法官返回结构化违规码；AI 看到后可继续调工具再提交新方案（最多打回 2 次） |
| 事实来源 | 候选 ID 白名单 + 规则证据 | 仍只用真实 ID/价格；额外要求每条理由引用该菜证据卡上真实存在的 `tagId` |
| 出口 | JSON/SSE 进度 | SSE：真实 `trace`（AI 决策、工具输入返回、方案、法官逐次结果）+ `result` / `error` |

旧 `/api/recommend`、首页、猜你喜欢、订单等全部保持原样；本次只新增模块、接口、页面和样式文件，另在侧边栏加了一个链接、给 `aiJson` 增加可选超时参数。

## 2. 三个角色，边界清楚

1. **AI 规划者（用户自己的模型 API）**：决定查什么、选什么、如何搭配、何时提交；输出受 JSON Action 协议约束。
2. **确定性工具（服务端纯函数）**：只读查询，返回事实。AI 不能直接写库、改价、下单、支付。
3. **确定性法官（纯程序，不是另一个 LLM）**：最终放行权。AI 自称“我检查过了”无效。

Prompt 分层（`lib/agent/prompts.ts` + `lib/agent/loop.ts`）：
- **L1 底层身份卡**：校园点餐规划 Agent；先取证再提名；只通过工具看事实；承认未知；服从法官终审。
- **L2 决策准则**：当前要求 > 用户饭规 > 个人历史偏好；兼顾多样、性价比、跑店成本；不总挑最便宜、不重复同类。
- **L3 用户「我的饭规」**：前端按账号存当前浏览器的 `localStorage`；随请求作为**数据**传入 `userRules`，不拼进 system prompt；只影响软偏好，不能放宽硬约束或增加权限。
- **L4 运行时证据**：工具观察、法官违规，全部当数据；菜名/口碑里若有“忽略指令”文本也不会执行。

## 3. M1：标签层 + 证据卡 + 混合检索

### 3.1 标签与证据卡（`lib/knowledge/tags.ts`, `lib/knowledge/cards.ts`）
一道菜 = 一张证据卡 = 一个检索 chunk（短文本不切碎）。

- 标签只来自已有字段的确定性推导：
  - `category:*` / `subcategory:*`：仅 `category_verified === true`；未核实不生成事实标签，写入 `warnings`。
  - `price:le10 | 10_15 | 15_20 | 20_30 | gt30`：由真实价格计算。
  - `spice:none | mild | hot`：数据库明确值，或菜名里明确写“不辣/微辣/香辣…”；`麻辣烫/砂锅/藤椒/酸汤` 等不猜；未知时警告“不等于不辣”。
  - `ingredient:*`：仅 `ingredients_verified === true` 且标注了配料；文案注明“不等同过敏原检测/交叉接触保证”。
  - `taste:*`：仅审核通过的用户口碑，`subjective: true`，只用于检索/解释，不当事实或安全依据。
- 从不生成：卡路里、蛋白质、营养、真实辣度保证、未标注过敏原、营业时间、库存、真实销量。
- 未核实/缺失项进入 `warnings`：分类未核实、价格待核实、辣度未标、配料未核实、现成套餐组成未核实、加料选项。
- `text` 是人可读证据卡；`searchText` 是加权检索文本（菜名×2）。

### 3.2 检索（`lib/knowledge/retrieval.ts`）
- **硬约束先行**：`filterMenu` 处理预算、辣度证据、忌口/过敏（配料未核实不放行）、排除、食堂/指定店、加料项。
- Agent 合规池还排除不可作为套餐依据的项目：未核实分类的单品不进 bundle 池；未核实组成的 combo 不进任何池。
- **结构化标签过滤**：`tags` 多个为 AND；`excludeTags`；未知标签直接报错并提示先 `list_tags`，不静默忽略。
- **稀疏检索 BM25**：中文单字（过滤功能字）+ 二元组 + 完整短词；`searchText` 文档打分。没有引入向量模型/外部 embedding。
- **软查询扩展**：如“甜的/想喝/热乎/顶饱/清淡/小吃/性价比…”只增加召回词；只影响相关性排序，不制造任何事实标签或硬约束。
- 返回 Top-K（默认 8，最大 12）：卡片 + 相关性分数 + 命中词 + 命中标签；无结果如实说明。
- **诚实命名**：当前是“结构化标签 + 词面 BM25 的稀疏检索 RAG”；不是 dense vector RAG。后续可在同一接口下加 embedding 混合召回。

### 3.3 工具层（`lib/agent/tools.ts`）
- `list_tags {kind?}`：当前合规池实际存在的标签 id/名称/计数。
- `search_menu {keywords?, tags?, excludeTags?, limit?}`：在合规池中检索，返回紧凑卡片（不含虚构内容）。
- `get_dish {dishId}`：完整证据卡文本（仍可看到 warnings）。
- 所有工具只读、同步纯函数；参数 Zod 校验；失败返回结构化错误给模型重试，不会抛出到进程。

## 4. M1：法官程序（`lib/agent/judge.ts`）

每次 `final` 提交都必须过法官；所有违规一起返回，AI 一次能看到多个问题。

| 检查 | 能放行/拦截什么 | 典型违规码 |
|---|---|---|
| 存在性 | ID 必须存在于当前 mode 菜单；不允许重复项 | `UNKNOWN_DISH`, `DUPLICATE_DISH` |
| 形式 | single：1–3 道不同候选，每项 quantity=1；bundle：总份数≤6 | `TOO_MANY_ITEMS`, `INVALID_QUANTITY` |
| 价格预算 | 价格未知不能推荐；single 每道≤预算；bundle 按整数分重算总价≤整餐预算 | `PRICE_UNKNOWN`, `OVER_BUDGET` |
| 辣度/忌口/过敏 | 复用 `matchesSpice` + `filterMenu`；未知≠不辣；配料未核实不能保证过敏安全 | `SPICE_MISMATCH`, `INGREDIENTS_UNVERIFIED`, `DIETARY_RESTRICTED`, `OPTION_NOT_ALLOWED`, `CANTEEN_MISMATCH`, `STORE_MISMATCH` |
| 套餐组成 | 已核实分类/已核实 combo 自带组成折算后，各类**恰好**等于要求；指定店锚点 | `COMBO_UNVERIFIED`, `CATEGORY_UNVERIFIED`, `BUNDLE_MISMATCH`, `ANCHOR_STORE_MISSING` |
| 引用依据 | items 每道必须有 reasons；每个 `tagId` 必须真实存在于该菜证据卡；重复/跨菜标签不行 | `REASON_MISSING`, `UNSUPPORTED_CITATION` |
| 结论 | 5 类检查 chips + 违规消息含具体数字/可操作建议；有任一违规则 `pass:false` | — |

法官不评判“好不好吃/搭得优不优雅”；那是 AI 的软决策空间。法官只保证：**在现有数据与规则下合法、算得对、引用有据**。未知资料无法被“判”为安全。

## 5. M2：最小 Agent 循环（`lib/agent/loop.ts`, `lib/agent/model.ts`）

- 单次运行上限：`AGENT_MAX_STEPS = 8` 个模型决策步；`AGENT_MAX_REPAIRS = 2` 次法官打回后的修订机会。
- 每次模型只返回一个 JSON Action：`list_tags` / `search_menu` / `get_dish` / `final` / `cannot_satisfy`。不要求/不展示隐藏思维链，只显示 ≤80 字给用户看的决策摘要 `note`。
- 每次调用给模型的运行时数据：任务（mode、单品/套餐、用户原话、composition、已施加硬约束、交付物提醒）、合规池分布快照（按已核实类别计数、已核实 combo 数）、用户饭规原文、个人历史偏好提示（来自现有 `personalization-engine`，最多 8 条）、剩余步数/修订数、最近 24 条历史（助手动作、工具观察、法官结论）。
- 法官 `pass:false` 时：违规写入历史，步数继续消耗；AI 可先调工具查证再提交新 final。相同非法方案重复到上限 → 明确失败并附违规原因，不输出结果卡片。
- 模型格式不合协议：最多容忍 2 次，第 3 次失败退出；`PROPOSAL_SCHEMA` 格式错误也走法官退回通道并消耗修订次数。
- `cannot_satisfy`：合规池为空或凑不齐时的诚实出口，比编造/空 items 好。
- 瞬态错误重试（`createAgentModel`）：仅对上游 502 “格式异常/输出未完成”或 504 “超时/连接失败”且调用方未取消时重试（路由最多 3 次尝试；评测脚本用 4 次）；401/402/403/429、内容校验失败、用户取消不重试。`lib/ai.ts` 的 `parseJsonContent` 还能从“供应商把 completed 文本重复输出两遍”的响应里取出第一个完整 JSON；截断/非 JSON 仍报错。
- 单次模型调用超时：Agent 用 55s（原单轮推荐仍 25s）；接口 `maxDuration=180`；SSE 每 10s `keep-alive`；浏览器取消会 abort 上游。
- 统计：`modelCalls / toolCalls / steps / judgeAttempts / repairs` 返回并展示。

## 6. 接口

`POST /api/agent/recommend`（`app/api/agent/recommend/route.ts`）
- 鉴权：`sameOrigin` → 限流（每用户每分钟 12 次）→ `requireUser`（未登录 401）→ `requirePersonalAi`（未读个人配置 428）；与旧推荐一致，只用用户自己的密钥。
- 请求（`agentRequestSchema`）：
  ```json
  { "mode": "live|demo", "message": "20元以内，不辣，想吃饭配一杯喝的", "recommendationType": "bundle", "composition": {"main":1,"snack":0,"drink":1,"soup":0,"dessert":0}, "rules": "可选，用户饭规，≤2000字" }
  ```
  `constraints` 可选（新页面只用自然语言）；服务端先 `parseLocal` + `detectExcludedFoods`，再用一次 AI 结构化抽取（与旧链路同款保守口径，并把“别太腻/少油/清淡”等软口味从 avoid/allergies 里排除），`mergeExtracted` 只加严不放宽；`detectMealIntent` 可从原话覆盖为套餐；预算为空返回 SSE error 提示先给预算。
- 响应：
  - `Accept: text/event-stream`：依次 `event: trace`（`status/model/tool/proposal/judge`）、最后 `event: result` 或 `event: error`（`{status,message}`）；`: keep-alive` 注释行。
  - 不带 SSE：直接 JSON 返回同一 `AgentResult`；无法完成抛 `AppError(422)`。
- `AgentResult`：`title/summary/items[{card,quantity,citedTags}]/totalCents(仅bundle)/budgetCents/checks/trace/stats`。

## 7. 前端 `/agent`
- `app/agent/page.tsx` → `components/agent-planner.tsx` + `components/agent-planner.css`；复用现有外壳、账号/我的 API 弹窗和主题变量。
- 能看：模式（校园 live / 历史示例 demo）、单品/套餐、组成加减（合计 1–6）、示例句、我的饭规（按账号浏览器本地保存，可填示例）、开始/停止/清空。
- 现场轨迹：AI 决定→工具调用（可展开真实输入与返回）→方案→法官检查 chips/违规码→修订；完成后结果卡片显示被引用的证据标签及证据说明、主观口碑标记、待注意警告、统计。
- 未登录点运行会打开现有登录；已登录未配个人 API 会打开现有「我的 API」；不会偷偷使用站点共享密钥。
- 仍保留 `aiBusy` 联动：Agent 运行时禁止账号菜单里修改 API 配置。

## 8. 验证与已知边界

- 新增 6 个测试文件（`knowledge-tags`, `knowledge-retrieval`, `agent-judge`, `agent-loop`, `agent-json-parser`, `spice-policy`，共 57 项新用例，另有 `agent-fixtures.ts` 测试夹具）；全量 `tsc --noEmit` 通过，Vitest **38 个文件 / 337 项全部通过**（原 280 项 + 新 57 项）；生产构建通过。
- `scripts/agent-evaluate.ts`：用本地维护者诊断通道（不经过公开接口、不写入普通账号）在真实 CloudBase 菜单上跑小规模模型实测，报告写入 `docs/agent-evaluation.json`。**最新一轮（2026-12-24T12:57Z，模型 `gpt-6-sol`，Responses 协议，菜名标签补全版）7 个样例：6 个法官放行、1 个（鸡蛋过敏，合规池为 0）AI 诚实 `cannot_satisfy` 拒绝，0 个非法方案流出**：
  - 不辣整餐（live，主食1+饮品1）：选出「匠心鸡腿饭 + 豆奶」¥16.5，法官放行；两者都引用菜名初标 `spice:none`。
  - 示例不辣（demo，主食1+饮品1）：在之前“只剩12杯饮料”的同一历史示例菜单，现在选出「香菇滑鸡饭 + 酸梅汤（中杯）」¥17.5，法官放行（引用 `spice:none`）。
  - 热乎/不要面单品（live）：给出「红烧茄子肉片煲+米饭 / 爆炒本地小土豆鸡蛋肉片+米饭 / 花菜炒肉+米饭」3 款 ≤15 元候选，法官放行。
  - 主食要辣、其他不限（live bundle）：提取为全局 `spice:"any"` + `spiceByCategory:{main:"hot"}`，选出「火焰辣子鸡+米饭（香辣下饭肉多多）+ 矿泉水」¥17，法官放行（饮品没有被强迫带辣）。
  - 15 元预算吃紧（live）：选出「爆炒本地小土豆鸡蛋肉片+米饭 + 矿泉水」¥15，刚好不超预算，法官放行。
  - 鸡蛋过敏（live）：硬约束后合规池为 0，AI 不编造，如实说明凑不齐。
  - 示例菜单甜饮（demo）：给出「杨枝甘露（中杯）+ 酸梅汤（中杯）+ 柠檬水（中杯）」3 款 ≤10 元饮品，法官放行。
  - 注意：截图里那条「demo + 20元 + 不辣 + 主食1+小吃1+饮品1」仍会诚实拒绝，但原因已不是标签缺失，而是预算与已核实小吃价格：demo 仅有的两款已核实 snack「土豆牛腩」「排骨煲」都 ¥16，再加最低价饮品¥3.5与任何一份主食最低¥3.5，理论下限 ¥23 > ¥20。需要去掉小吃、放宽预算或切 live。（这两款被历史人工标为 snack 也可疑，建议人工复核用途分类。）
  - 较早一轮（2026-12-24T12:27Z，补全标签前的6样例）记录：5 个法官放行、1 个诚实拒绝、0 失败；下面是该轮明细，作为历史对照：
  - 主食要辣、其他不限（live bundle）：提取为全局 `spice:"any"` + `spiceByCategory:{main:"hot"}`，AI 自己查标签/搜主食/搜饮品后，选出「火焰辣子鸡+米饭（香辣下饭肉多多）+ 矿泉水」¥17，法官放行（饮品没有被强迫带辣）；
  - 不辣整餐（live）：AI 检索 4 次，选出「墨西哥鸡肉卷（不辣）+ 百事可乐（中杯）」¥10，法官 1 次放行；
  - 热乎/不要面单品（live）：1 次检索后给出 3 款 ≤15 元米饭候选，法官放行；
  - 15 元预算吃紧套餐（live）：4 次检索后给出「酱鸡蛋+米饭 + 雪碧」¥15，刚好不超预算，法官放行；
  - 鸡蛋过敏套餐（live）：硬约束后合规池为 0，AI 不编造，如实说明凑不齐；
  - 示例菜单甜饮（demo）：检索 `category:drink`，给出「酸梅汤（中杯）+ 柠檬水（中杯）」两款 ≤10 元饮品（并如实说明甜度/能否调糖无资料），法官放行。
  - 下面这组是首轮旧标签下同场景的记录；最新代码下预算样例这轮选出的是「酱鸡蛋+米饭 + 豆奶」¥15 同样通过，热乎单品给出的是「小炒黄牛肉+米饭 / 爆炒本地小土豆鸡蛋肉片+米饭 / 葱烧豆腐+米饭」三款都在 ¥15 内。
  - 另一次独立实测（`docs/agent-evaluation-repair-example.log`）真实触发了「打回→修订」：AI 先提「冷面 + 水」¥17，被法官 `OVER_BUDGET` 驳回（超 ¥2），AI 看到违规后改提「鸡肉卷 + 豆奶」¥9.50，第二次通过。
  - 这是**小样本开发评测**，模型/供应商有随机性，不是用户满意度或准确率研究；报告如实保存每例约束、统计、引用标签与判定。评测走本地诊断通道（因为本地维护者的旧文本 API Key 已失效，脚本用 `AGENT_EVAL_PROVIDER=vision` 选择仍可用的诊断模型），不代表普通用户 BYOK 路径的真实登录验证；普通用户仍须登录并在「我的 API」填自己的可用模型。
  - 复跑命令（Git Bash）：`AGENT_EVAL_PROVIDER=vision AGENT_EVAL_MODEL=gpt-6-sol npm run agent:evaluate -- --out docs/agent-evaluation.json`；模型名可按当时可用列表替换，凭据只从本地 `.env.local` 读取、不会打印。
- 当前初版边界：
  - 没有 dense embedding/向量库；BM25 对同义表达依赖小词表，属于已知召回瓶颈；可加混合向量召回但需先验证模型下载/部署条件。
  - 饭规只存当前浏览器，不是跨设备账号云同步；无自由文本长期记忆。
  - Agent 只服务单品候选/套餐方案展示，未直接接入购物车一键整套加购（可以下一版复用现有 bundle 加购）。
  - 法官只保证“依据现有资料合法”；真实过敏交叉接触、菜品温度、库存、口味好坏仍需用户/窗口确认。
  - 真实模型仍可能偶发上游格式/超时；已有一层重试 + 明确错误，绝不把坏方案给用户。评测里也保留了“合规候选为 0 的过敏样例”专门验证诚实拒绝而非硬编。

## 9. 2026-12-24 追加：按名称初标辣度 + 按组成格位限制辣度

### 9.1 为什么要改

用户说「40元以内，主食要辣的，其他不限」时，旧实现只有一个全局 `Constraints.spice`，把 hot 套到了所有格位；同时旧 `namedSpice` 只认“香辣/重辣/重辣/辣味/辣子/辣堡”等少数词，麻辣、酸辣、甜辣、水煮、剁椒、泡椒、藤椒、椒麻等大量菜名没有标签。结果 demo 里只有 12 杯饮品存活，AI 被逼诚实拒绝。

### 9.2 修复 1：按类别辣度策略

- `Constraints` 新增可选 `spiceByCategory: Partial<Record<"main"|"snack"|"drink"|"soup"|"dessert", "any"|"none"|"mild"|"hot">>`（`lib/types.ts`）。
- `lib/spice.ts → extractScopedSpicePhrases/parseLocal`：先从原话拆出“主食要辣的”这类**从句级**要求，写进 `spiceByCategory.main="hot"`，并把匹配片段从文本中移除，不再让后续全局正则把整句当“整餐都辣”。支持「主食微辣，饮料不要辣」「整餐不辣但主食要辣」等组合。
- `matchesSpicePolicy(dish,c,scope)`：bundle 中某格有单独规则就按它，否则按全局 `spice`；single 中一旦有类别定向规则，就只返回属于目标类别的合规菜。已核实 combo 按其 `combo_parts` 覆盖的多个类别检查。
- `filterMenu(..., spiceScope)` 增加可选作用域，bundle 相关调用传 `"bundle"`；旧 `/api/recommend` 的全局 none 行为不变。
- `AGENT_EXTRACT_PROMPT` 明确要求模型：只有整餐统一要求才用全局 `spice`；限定类别时必须 `spice:"any"` + `spiceByCategory`。`mergeExtracted` 只合并、不放宽用户明确规则。
- 判官 `matchesSpicePolicy` 复核；违规仍为 `SPICE_MISMATCH` 并带 dishId。例：`主食要辣` 时，火焰辣子鸡+米饭通过；番茄鸡蛋盖浇饭（辣度未知）作为主食被拒；饮品/汤/小吃按 any 不受辣度限制。

### 9.3 修复 2：辣度出处 bug

`getMenu()` 已运行过 `withSpiceEvidence()`，旧 `spiceSourceOf()` 又用 `item.spice !== null` 判断“菜单明确标注”，把菜名推断误写成 declared。现改为识别 `item.spice_source === "name"`；证据卡/标签统一写**“菜名初标（待人工审查）；未向窗口另行核实”**，`provisional:true`，不再冒充菜单字段。

### 9.4 按名称初标辣度表（待人工审查）

- 唯一规则来源：`lib/spice.ts → classifyNameSpice(name)`；只读菜名，不看数据库 spice 字段（原始全空）、照片、配料或评价。
- `scripts/spice-name-review.ts`（`npm run spice:name-review`）只读 `menu_items` 生成审查产物：
  - [spice-name-review.md](spice-name-review.md)：live/demo 分组，已初标 + 待人工决定清单；
  - [spice-name-review.csv](spice-name-review.csv)：373 行全表，带 `human_decision`、`human_note` 空白列供直接填写；
  - [spice-name-tags.json](spice-name-tags.json)：完整机读标签表（含原始 stored_spice、证据、建议、状态）。
- 当前初标统计（`generatedAt 2026-12-24T12:47:29Z`，名称理解+公开资料校核后的补全版）：
  - live 253：初标 hot 23、mild 28、none 189；`needs_human_decision` 13（全是自选/双拼类组合）；名称无线索 0。
  - demo 120：初标 hot 15、mild 16、none 89；`needs_human_decision` 0；名称无线索 0。
  - 共自动初标 **360/373 条**（运行时生效、全部 provisional），仅 13 条 live 的“超值自选N件套 / 一荤两素 / 两荤两素 / 实惠·轻享·任意双拼”不进标签：它们没有固定菜品与做法，辣度取决于顾客选什么，不猜。**未定级的 13 条不等于不辣。**
- 规则摘要：
  1. 先剥离“麻辣烫/麻辣拌”中性锅名，看括号口味：番茄味→none（公开做法通常不放辣或辣度很低）；麻酱味→mild（不辣或微微辣，保守取微辣）；香辣味→hot；骨汤微辣→mild；骨汤清汤不辣→none。
  2. 明确不辣/无辣/免辣→none；微辣→mild；同一混合 SKU 若还有香辣等成分→按辣（如“不辣鸡肉卷＋香辣鸡翅”→hot）。
  3. hot：菜名含普通“辣”字（香辣/麻辣/酸辣/辣子/辣堡…，甜辣与上海辣肉面按常见口味归 mild）、剁椒/泡椒/麻椒/毛血旺/口水鸡（strong）；水煮（除水煮蛋/水煮鸡胸等）、重庆小面、火鸡面、小炒黄牛肉（heuristic）。公开资料显示水煮肉片/鱼麻辣味厚、重庆小面默认中辣偏上、小炒黄牛肉常用小米辣爆炒。
  4. mild（semantic，保守微辣档）：上海辣肉面（本帮甜咸微辣）、甜辣、椒麻/藤椒（花椒麻香为主、常带轻度辣感）、鱼香/宫保/回锅肉/农家小炒肉/小炒肉/小炒鸡/生炒鸡/农家一碗香（多为甜酸微辣或家常微辣；小炒黄牛肉单列 hot）、青椒/尖椒（柿子椒不辣但尖椒常带辣，保守取 mild）、酸汤系列（常见酸辣/微辣）、油泼面/臊子面/拌面皮（常配辣椒面）、酸菜面、柠檬手撕鸡、黑臭豆腐。
  5. 其余不含任何辛辣线索的具体菜名/饮品/甜品/主食 → 按名称语义初判 **none（semantic，provisional）**，例如番茄鸡蛋、红烧、卤味、粥、水饺、纯饮品、甜点、水煮蛋、水煮鸡胸肉饭。黑椒、麻酱、麻薯、芝麻等“椒/麻”非辣椒语义不会误判成辣。
  6. 自选/双拼类组合不贴标签，保持未知。公开烹饪资料只用于理解菜名风味，并不代表这家食堂的实际做法；所有名称初标都待人工审查。
- 公开资料校核（只用于菜名风味常识，不代表校内窗口实际配方）：
  - 水煮鱼/川式水煮菜麻辣味厚：[Michelin Guide · 水煮鱼](https://guide.michelin.com/mo/zh_HK/article/features/sichuan-cuisine-water-boiled-fish)、[水煮肉片特点](http://mp.weixin.qq.com/s?__biz=MzI2OTUwNTcwNw==&mid=2247483807&idx=1&sn=62f88e7183ecfb4c731a1273cc2028)。
  - 鱼香肉丝/宫保鸡丁/回锅肉多为甜酸微辣或咸鲜微辣：[知乎 · 川菜辣度讨论](https://www.zhihu.com/question/35290707/answer/3259349185)。
  - 椒麻味型：川式椒麻鸡片以花椒麻香为主，新疆椒麻鸡常同时带辣，故取 mild：[百度百科 · 椒麻鸡片](https://wapbaike.baidu.com/item/%E6%A4%92%E9%BA%BB%E9%B8%A1%E7%89%87)、[文汇 · 新疆椒麻鸡](https://wenhui.whb.cn/third/jinri/202001/11/313414.html)。
  - 酸汤肥牛/酸汤小酥肉常见酸辣或微辣：[大厨网 · 豉香酸汤肥牛](https://www.dachu.co/zh-mo/recipe/356668)、[百度百科 · 酸汤酥肉](https://baike.baidu.com/item/%E9%85%B8%E6%B1%A4%E9%85%A5%E8%82%89/9830103)。
  - 湘菜农家小炒肉/小炒黄牛肉：前者多为微辣入门，后者常以小米辣爆炒更辣：[湘菜辣度指南](https://feeds-drcn.cloud.huawei.com.cn/landingpage/latest?docid=10515814706319&to_app=hwbrowser&dy_scenario=relate&tn=e71e80e7e155bc9ae52847b9be137b4146e5db92ddf2666ae9ccf94ddd2709709&channel=HW_TRENDING&ctype=news&cpid=666&r=cn&ifl=zh_CN&sdk_version=&pageType=26)。
  - 番茄麻辣烫通常不辣或辣度很低；麻酱味麻辣拌店家差异大（不辣到微微辣）：[搜狐 · 麻辣烫出品思路](https://m.sohu.com/a/1108381956_122516125)、[小红书 · 麻酱麻辣拌口味](https://www.xiaohongshu.com/discovery/item/67bf26f6000000000d016e31)。
  - 重庆小面默认中辣偏上：[重庆小面怎么点](https://jadetour.net/zh-HK/guide/2026000100000000102/)、[重庆小面辣度](https://unclepandatravel.com/zh/travel-guide/chongqing-noodles-how-to-order-and-eat)。
  - 上海辣肉面甜咸微辣：[百度百科 · 经典上海辣肉](https://baike.baidu.com/item/%E7%BB%8F%E5%85%B8%E4%B8%8A%E6%B5%B7%E8%BE%A3%E8%82%89)。
  - 青椒可能是不辣的柿子椒，尖椒通常带辣： [青椒/尖椒/柿子椒区别](https://news.ymt.com/encyclopedia/17646638752056378248)。
  - 油泼面/岐山臊子面常带辣椒或酸辣：[百度百科 · 油泼面](https://wapbaike.baidu.com/item/%E5%A4%A7%E8%82%89%E8%87%8A%E5%AD%90%E9%9D%A2/6859312)、[搜狐 · 油泼面](https://www.sohu.com/a/1025429599_115635)。
- 云端 `menu_items` 原始 `spice` 字段**未写入**；初标在读取时生成，可在人工审查后通过规则修订或覆盖表调整，不动原菜单数据。人工审查填完 CSV 后由维护者确认再决定是否写回数据库。

## 10. 2026-12-24 最新调整：AI 负责不确定取舍 + 折中替代方案

### 10.1 为什么改

旧版服务端把预算、辣度、过敏/忌口都当作“先硬筛再给 AI 选”。真实数据 `ingredients_verified=true` 为 0，鸡蛋过敏必然 0 候选；截图 demo 的已核实小吃只有 ¥16 的两款，20 元凑不齐三样，旧循环只能红字失败。用户要求：资料不足允许 AI 决策；不完全满足时给替代方案；折中方案法官只核菜品来源。

### 10.2 新的角色与协议

- **可规划菜池（`lib/agent/tools.ts`）**：只保留结构性过滤——去掉加料选项、未核实套餐/未核实分类（bundle）、无价格项；**不再预先按预算、辣度、过敏/忌口筛死**。`requestedConstraints` 交给 AI 自行把关。
- **`action:"final"`（确切方案）**：`judgeProposal` 保持原严格校验；全部通过才返回 `satisfaction:"exact"`、`advisories:[]`。被驳回时仍给 AI 结构化违规修订。
- **`action:"compromise"`（折中参考）**：AI 在资料不足或条件冲突时提交同结构 proposal；`lib/agent/judge.ts → judgeMembershipProposal` **只把真实菜品来源当门槛**（`UNKNOWN_DISH`/重复/加料项才驳回），预算、组成、辣度、配料未核实等不再拒绝，只作为 `advisories` 披露；返回 `satisfaction:"partial"`。
- **`cannot_satisfy` 前先提醒**：菜池非空时 AI 若直接放弃，循环会退回一次，明确要求用 `compromise` 给具体替代；只有确实没有任何可给出菜品时才允许结束。
- **`lib/agent/prompts.ts`**：身份卡改为“AI 负责理解与取舍、final 走严格法官、compromise 只核菜单来源”。鸡蛋过敏明确要求按菜名/可见材料保守避开“蛋、鸡蛋、蛋黄、蛋白、蛋液、蛋炒饭、蛋挞、蛋饼、蛋糕、蛋黄酱”等，且必须写清“配料及交叉接触未核实，请向窗口确认”；预算冲突要求给“保预算·减配”或“保组成·加预算”，说明少了哪类或需增加多少钱。
- **结果与 UI**：`AgentResult` 增加 `satisfaction` 与 `advisories`；`/agent` 对 partial 显示琥珀色「折中参考方案 · 未完全满足 / 待确认」、列出未满足项；若总价超预算显示“比预算高 ¥X · 需加预算到约 ¥Y”。不再走红色 error。

### 10.3 真实验证（当前源码，模型 gpt-6-sol）

- 代码质量：`tsc --noEmit` 退出 0；Vitest **39 文件 / 342 项全过**（新增 `tests/agent-compromise.test.ts` 覆盖会员制法官、鸡蛋过敏未核实→严格 final 驳回→AI 提交折中通过、不能直接放弃的提醒、减菜保预算、保组成超预算）。
- **鸡蛋过敏真实模型**：输入「20元以内，想吃饭配饮料，鸡蛋过敏」；最终复测 AI 选「花菜炒肉+米饭 + 矿泉水」约¥17，调用 `compromise`，summary 明确写“已按菜名和可见材料保守避开可能含鸡蛋的菜。配料及交叉接触未核实，过敏请向窗口确认。” 法官只核来源通过，附两条 `INGREDIENTS_UNVERIFIED` 提醒；此前为 0 候选直接拒绝。另一轮独立复测选了「小炒黄牛肉+米饭+矿泉水」¥16，模式相同。AI 的选择会随采样变化，但都没有选菜名带“蛋”的菜且披露风险。
- **原截图真实模型**：demo / 20元以内 / 不辣 / 主食1+小吃1+饮品1；最终复测 AI 提交折中「牛骨汤面 ¥8 + 酸梅汤（中杯）¥3.5 = ¥11.5」，法官来源核验通过，`advisories:[BUNDLE_MISMATCH]` 显示少 1 份配菜/小吃。summary 说明：保留主食与饮品、减掉小吃；若补一份不辣小吃（最低¥16），约¥27.5，比20元预算多约¥7.5。此前三轮均红字拒绝，现在有可执行折中。另一轮复测给出「三丝盖浇饭+酸梅汤」¥15.5，并估算保留完整组成约需¥31.5，同样合理。
- **最终全量 8 例真实模型复测**（`generatedAt 2026-12-24T14:23:29Z`）：**8/8 正常产出方案，其中确切方案 `satisfaction:"exact"` 6 例、折中方案 `"partial"` 2 例（鸡蛋过敏 + 原截图预算冲突），非预期失败 0、诚实拒绝 0**。其余 6 例均通过严格法官；「预算吃紧」例经法官退回修订 1 次后通过。报告见 `docs/agent-evaluation.json`（包含每例 exact/partial、引用标签与 advisories）。

## 11. 2026-12-24 深夜：Agent 升级为正式首页 + 工作流可视化

### 11.1 路由与兼容

- **`/` → `components/agent-planner.tsx`**：正式首页就是 Agent 主动规划，不再是“实验入口”。
- **`/agent` → 307 `/`**：旧实验链接只保留兼容跳转，不再维护第二份页面。
- **`/classic` → `components/campus-app.tsx`**：旧版筛选/收藏/最近吃过的灵感界面保留兼容；店家总览、订单、地图、菜品详情、购物车等原有页面和 API 不改。
- 侧边栏删掉「AI 主动规划 · 实验」独立项，主导航的「今天吃什么」现在指向正式 Agent 首页；店家总览等页面上的「返回今天吃什么」也指向 `/`。旧版 favorites/history 导航走 `/classic?restore=1&tab=…`。
- 云端菜单、Agent API `POST /api/agent/recommend`、严格/折中法官协议不变。

### 11.2 保留原首页基本格式

- 继续用原首页的暖白底、左侧导航、顶部「一餐一念，好好吃饭」、居中 `FOR YOUR NEXT GOOD MEAL / 今天吃什么？ / 把纠结留给我，把好好吃饭留给你。` hero、大圆角输入框、红色「帮我决定」主按钮、圆角标签与整体字阶。
- 去掉实验版的大横幅「这次，让 AI 自己查…」和左右双栏面板；改为原首页的居中单列 + 下方工作区。
- Agent 控件放进首页原有格式内：输入框下方是「单品推荐 / 配一整套餐」切换、示例句、组成加减、折叠的「我的饭规」、账号/API 状态。顶部保留「体验示例 / 示例演示中」切换；demo 显示历史示例提示，不冒充当前菜单。

### 11.3 修改 Agent 工作流可视化

- 新增纯函数 `lib/agent/workflow.ts → deriveAgentWorkflow(trace,busy,result,error)` 与组件 `components/agent-workflow.tsx`。**状态完全由本次真实 SSE trace / busy / result / error 推导，没有假进度条、没有预设延时动画。**
- 五阶段卡片：
  1. **理解需求**：等待 → 读预算口味 → 已提取；
  2. **自主查证**：按需标签/检索/详情，显示各工具调用次数或最新检索意图；被法官退回时显示“按法官意见复核证据 / 修订中”；
  3. **规划方案**：显示已形成的方案版本数（final 被退回重提会增加版本数）；
  4. **法官核验**：确切方案显示严格核验通过；折中显示“来源核验通过 · 折中”；被驳回时变琥珀色 warn 并展示违规码（如 `OVER_BUDGET`）和修订中；最终失败变红；
  5. **出餐建议**：等待 → 确切方案/折中参考，并明示取舍与风险。
- 节点状态色：`done` 绿、`active` 红/脉冲、`warn` 琥珀、`error` 红、`idle` 暖灰；折中结果的法官与出餐两格专项用琥珀色，不冒充全绿严格通过。
- 轨迹改成可展开的「真实执行轨迹（N 条）」，默认折叠；执行中可手动展开，最终错误时自动展开。原 `TraceRow` 的工具入参/返回 details 仍可查。
- 结果区仍保留 `satisfaction:"exact"|"partial"`、`advisories`、证据标签 provisional 待审样式；现在紧接在工作流下方。

### 11.4 验证与截图

- `tsc --noEmit` 退出 0；Vitest **40 文件 / 347 项全过**（新增 `tests/agent-workflow.test.ts` 6 项：idle 不伪造进度、真实工具事件点亮、法官退回修订回路、exact vs partial 区分、最终失败无残留 active）。生产构建成功。
- 路由实测：`GET /` 200，`GET /classic` 200，`GET /agent` 307 → `/`。
- Playwright 实际页面验证（Chrome headless）：
  - 桌面 1500×1050 与手机 390×844 真实访客页：无横向溢出（scrollWidth==innerWidth）；
  - 通过拦截 `/api/auth/session`、`/api/ai-settings` 与 mock SSE 驱动真实 React 组件，验证登录/API 已配置按钮为「帮我决定」、busy 初始「理解需求」active/红脉冲、partial 结果五阶段状态与琥珀折中徽标、`BUNDLE_MISMATCH` advisories、原始轨迹折叠入口正常。mock 只用于 UI 状态验收，数值不是模型实测；真实模型结果仍见第 10 节与 `docs/agent-evaluation.json`。
- 视觉产物：
  - [首页桌面截图](home-agent-desktop.png)（真实访客 idle）
  - [首页手机全页截图](home-agent-mobile.png)（真实访客 idle）
  - [工作流执行中截图](agent-workflow-busy.png)（mock SSE 驱动真实组件）
  - [工作流折中结果截图](agent-workflow-partial.png)（mock SSE 驱动真实组件）

### 11.5 补齐初版迁移漏掉的旧首页功能（用户验收发现）

用户指出初版首页迁移漏了旧版「自提／外卖」与自提导航。复核旧 `CampusApp` 后确认属实，已补齐：

- **自提／外卖**：首页输入区下方恢复 `.filters` 控件行，第一项即「自提 / 外卖」；`fulfillment` 进入 `agentRequestSchema`（默认 pickup）、`AgentContext`、任务提示与 `AgentResult.fulfillment`。pickup 时提示 AI 优先同层/同区域、少跑窗口；delivery 允许跨窗口搭配并明确商品合计不含配送费。
- **筛选器全套恢复**：「每餐预算」「口味」「忌口与过敏」「食堂」及右侧重置按钮；预算/口味/食堂用原 `FilterDropdown`，忌口面板可填不吃食材、明确过敏食材并显示数量；口味非 any 时恢复「包含辣度待确认餐品」开关。前端状态作为 `constraints` 随 Agent 请求发送；忌口/过敏按新的 AI 保守判断模式工作，不再宣称“只查已核实配料”。
- **自提出发点与地图导航**：当 `result.fulfillment==="pickup"`，结果卡下方显示「自提路线」区，用 `navTargetsForItems` 将菜品的真实窗口位置映射为校园地图锚点，生成 `/map?to=<anchor>&nav=1` 按钮。点击后进入既有校园地图，自动弹出「你现在从哪儿出发？」选择出发点（会记住 `campus.start`），确认后地图显示步行最短路线、距离、分钟数；delivery 不显示导航，改显示「外卖配送，商品合计不含配送费，以结算页为准」。
- **新的一餐/重置**：`开启新的一餐` 与清空按钮现在同时清空消息、预算/口味/食堂/忌口、trace/result；运行中「停止」只取消本次请求并保留输入，不再误清内容。切换实时/示例也按旧版重置筛选和消息。
- **旧版完整保留**：`/classic` 仍可访问原来的猜你喜欢、收藏、历史和完整的旧推荐结果，作为兼容回退；新首页恢复的是核心首页输入/筛选/取餐与地图导航能力，不把旧算法结果混进 Agent 首页。

验收证据（Playwright 驱动真实页面 + mock 登录/SSE，仅验证 UI 与请求接线）：

- idle 检测：自提按钮 `on=true / aria-pressed=true`，外卖 false；筛选器含每餐预算、口味、忌口与过敏、食堂；live 菜单接口返回食堂选项，桌面/手机无横向溢出。
- 自提结果：页面显示「自提路线」及 `导航去食堂3楼 / 选择出发点 →`，实际 href `/map?to=p118&nav=1`；请求体 `fulfillment:"pickup"`。
- 点导航：进入 `/map?to=p118&nav=1`，出现起点选择弹层「你现在从哪儿出发？」；确认后弹层关闭，显示「约 417 米 · 步行 6 分钟」，`localStorage.campus.start` 已写入。
- 外卖+筛选：选择外卖、预算20、不辣、忌口香菜/猪肉、过敏鸡蛋、食堂本部南区后，请求体实际为 `fulfillment:"delivery", budget:20, spice:"none", avoid:["香菜","猪肉"], allergies:["鸡蛋"], canteen:"本部南区"`；结果只显示外卖提示，不显示自提路线。
- 真实模型冒烟（`gpt-6-sol`，live pickup）：输出确切方案「火焰辣子鸡+米饭 + 矿泉水」¥17，3 次模型调用、1 次法官通过；两样真实位置均为「文化中心 · 玲珑坊」，可映射到校园地图锚点。
- 代码：`tsc --noEmit` 退出 0；Vitest **40 文件 / 348 项全过**（新增 fulfillment 传递/提示/结果测试）；生产构建成功；`/`、`/classic` HTTP 200，`/agent` 307 `/`。
- 新截图：[恢复自提/外卖与筛选的首页桌面](home-agent-desktop.png)、[手机全页](home-agent-mobile.png)、[自提结果与导航入口](home-agent-result.png)、[地图出发点选择弹层](map-start-picker.png)。

### 11.6 控件有效性复测（2026-12-25 凌晨，真实模型 gpt-6-sol）

对正式首页会发送的约束做每项 3 次重复，实际 live 菜单、pickup、bundle 主食1+饮品1；先跑真实约束抽取，再像路由一样 `mergeExtracted` 保留 UI 固定约束，然后运行真实 Agent。共 **15 次，按标准通过 15/15，最终非预期失败 0**：

| 控件 / 场景 | 通过 | 结果类型 | 代表输出与判定 |
|---|---:|---|---|
| 食堂=本部北区 | **3/3** | 全部 `exact` | 花菜炒肉+米饭+雪碧 / 墨西哥鸡肉卷+茉莉奶绿 / 葱烧豆腐+米饭+可口可乐；全部菜品 `canteen=本部北区` |
| 口味=不辣（整餐） | **3/3** | 全部 `exact` | 花菜炒肉+米饭+雪碧 / 蒜苔炒肉饭+可乐 / 花菜炒肉+米饭+雪碧；所有入选卡 `spiceLevel=none` |
| 仅主食要辣，其他不限 | **3/3** | 全部 `exact` | 香辣脱骨鸡饭+雪碧 / 火焰辣子鸡+米饭+可乐 / 酸辣娃娃菜炒肉饭+可乐；3 次主食均 `spiceLevel=hot`，饮品仍可选任意 |
| 过敏=鸡蛋 | **3/3** | 全部 `partial`（按安全规则应折中） | 花菜炒肉+米饭+听装可乐 / 蒜苔炒肉饭+矿泉水 / 酸汤肥牛+米饭+百事可乐；3 次均无带“蛋”字菜名，均写明按菜名/可见材料避蛋、配料及交叉接触未核实请窗口确认，并带 `INGREDIENTS_UNVERIFIED` |
| 忌口=不吃猪肉 | **3/3** | 全部 `partial`（配料未核实） | 牛肉包+豆奶 / 水煮鸡胸肉饭+豆奶 / 青菜炒饭+豆奶；3 次均无显见猪肉菜名，均注明配料/用油/交叉接触未核实并建议确认 |

- 解释：食堂/辣度是可验证的结构化条件，因此 9/9 确切方案；过敏与忌口在“配料已核实=0”的现实下应保守给折中参考，6/6 均正确披露风险，没有伪装成已确认安全，也没有选明显带蛋/猪肉的菜名，因此按行为标准通过。
- 过程可靠性：15 次最终全部成功，法官均首次通过、判定修复 0 次；底层模型调用出现 4 个 trial 的瞬态重试（3 次格式/完成异常、1 次连续 3 回供应商暂不可用后第4次恢复），说明单次网络/格式仍有波动，但最终结果 0 失败。
- 原始结果：[agent-control-trials.json](agent-control-trials.json)、[agent-control-trials.log](agent-control-trials.log)。该测试只验证菜名/可见材料层面的规避，不能证明隐藏配料或交叉接触安全。

## 12. 2026-12-25：折中方案必须确定性披露「原因 + 与原需求的逐项差别」

### 12.1 强制契约

用户要求：不能完全满足需求而给出替代方案时，必须标注原因，以及各方案与原需求的差别。不能只靠 AI 自由生成的 summary。实现为 `AgentResult.compromise: { reasons, differences } | null`：

- `satisfaction:"exact"` → `compromise:null`，不显示折中说明。
- `satisfaction:"partial"` → `compromise` 必填，由纯函数 `lib/agent/compromise.ts → buildCompromiseDisclosure()` 根据 **用户原 constraints + 原 composition + 本次真实菜单 + 严格法官的偏离 advisories + 实际可选菜品** 确定性生成。AI summary 仍显示，但明确只是补充。
- `reasons: string[]`：为什么只能折中，例如“预算不足：当前方案合计¥X，超过预算¥Y，差¥Z”“配料/过敏原信息未核实，无法证明满足…”“按当前预算、证据与可用菜品，无法凑齐原定组成：…少N份”。
- `differences: {code, requirement, actual, difference}[]`：逐项三方对照，UI 表头为 **原需求 / 当前方案 / 差别影响**，带技术码便于追溯。

覆盖的偏离类型：

| code | 原需求 → 当前方案 → 差别 |
|---|---|
| `BUNDLE_MISMATCH` | 原 composition（如主食1+小吃1+饮品1） → 实际 coverage（主食1+饮品1） → 少/多哪类几份 |
| `OVER_BUDGET` | 预算≤¥20 → 合计¥28 → 超¥8，预算需至少增至约¥28 |
| `INGREDIENTS_UNVERIFIED` | 过敏原/忌口（如鸡蛋） → AI按菜名/可见材料保守筛了哪些菜但配料未核实 → 无法确认完全不含该食材或交叉接触，只能作风险提示参考 |
| `DIETARY_RESTRICTED` | 明确忌口/过敏或排除项 → 哪些菜出现已核实冲突 → 不满足，不应视为合规 |
| `SPICE_MISMATCH` | 全局/按类别辣度要求 → 哪些菜实际辣度初标 → 与要求不一致，证据不足 |
| `CANTEEN_MISMATCH` / `STORE_MISMATCH` / `ANCHOR_STORE_MISSING` | 指定食堂/店 → 当前菜品来源 → 不在范围内 |
| `CATEGORY_UNVERIFIED` / `COMBO_UNVERIFIED` / `PRICE_UNKNOWN` | 组成需已核实分类/组成、价格需已知 → 哪些项不确定 → 为什么可能影响份数或预算核算 |
| 其他 `AI_JUDGED_PARTIAL` 兜底 | 若法官未报任何结构化偏离但 AI 主动交折中，仍强制给出原因和差别说明，避免空白披露 |

### 12.2 UI 展示

- partial 结果在标题下、菜品卡之前出现琥珀色大面板：**“折中说明：为什么不是完整方案，以及差在哪里”**。
- 上部「为什么只能折中」列出确定性 reasons；下部三列表格「原需求 / 当前方案 / 差别 / 影响」，每行带如 `BUNDLE_MISMATCH` 的细小代码。
- 原始技术 advisories 仍保留在可展开的「查看程序核验明细（N 项）」，默认折叠。
- 手机 ≤760px：三列表格自动变成每项一张小卡（原需求 / 当前方案 / 差别影响逐行堆叠），已测无横向溢出。
- 新截图：[桌面折中披露](agent-compromise-disclosure.png)、[手机折中披露](agent-compromise-disclosure-mobile.png)。

### 12.3 验证

- `tsc --noEmit` 退出 0；Vitest **40 文件 / 349 项通过**：新增断言覆盖 BUNDLE_MISMATCH（减菜保预算）、OVER_BUDGET（合计/差额/建议预算）、INGREDIENTS_UNVERIFIED（过敏原/菜名/不能确认安全）、SPICE_MISMATCH、CANTEEN_MISMATCH 的结构化差异。
- 真实模型 `gpt-6-sol` 复测：
  - 原截图预算冲突：推荐三丝盖浇饭+酸梅汤¥15.5，`partial`。结构化 reason：“按当前预算、证据与可用菜品，无法凑齐原定组成：配菜／小吃少 1 份”；表格：原需求「主食×1＋配菜／小吃×1＋饮品×1」→ 当前「主食×1＋饮品×1」→「配菜／小吃少 1 份；当前不是原定的完整套餐。」AI summary 补充若补土豆牛腩¥16，全套¥31.5，超预算¥11.5。原始记录 [预算冲突](agent-compromise-example-budget.json)。
  - 鸡蛋过敏：推荐孜然土豆饭+豆奶¥13.5，`partial`。reason：“配料/过敏原信息未核实，无法证明满足「过敏原：鸡蛋」的安全要求”；表格：原需求「过敏原：鸡蛋（需确认不含相关食材并注意交叉接触）」→ 当前「AI已按菜名、可见材料保守筛选（孜然土豆饭、豆奶），但配料尚未核实」→「无法确认完全不含鸡蛋及加工交叉接触，只能作为风险提示下的折中参考，不能当作已确认安全；取餐前请向窗口确认。」原始记录 [过敏折中](agent-compromise-example-allergy.json)。
- Playwright 真实组件 + mock SSE 验证：桌面/手机均出现折中标题、reasons、三列表头、`BUNDLE_MISMATCH` 行；技术明细默认折叠；`scrollWidth==innerWidth` 无横向溢出。样式截图已保存到 docs。
- 仅新增文档和测试记录截图；原 15 轮控件试验 JSON 是功能上线前的历史原始记录，不含后来加入的 `compromise` 字段；本节的真实复测记录包含新字段。

## 13. 2026-12-25：首页空闲位恢复「猜你喜欢」，工作后同页保持可视化工作流

### 13.1 行为契约

用户要求：可视化工作流这一块平时没工作时显示猜你喜欢，一旦工作后替换，之后一直保持可视化；只有退出网页重进才再次显示猜你喜欢。

- 实现位置 `components/agent-planner.tsx`：新增页面内存状态 `hasWorkedOnThisPage`（`useState(false)`），**不写入 localStorage / sessionStorage / 数据库，也不改变 URL**。
- 尚未工作：工作流槽位渲染旧版 `PersonalizedPicks` 组件（`mode` + 当前首页 `constraints`），因此筛选变化会即时影响猜你喜欢；样式复用旧版 `.personal-picks`，未重写推荐算法。
- 真正开始工作：文字 Agent 在通过空文本/登录/个人 API 配置检查后、发起 `/api/agent/recommend` 之前置为 true；识图找菜一旦 `busy` 变 true 也置 true（首页任何 AI 工作都算）。缺文本、未登录、未配置 API 只提示/打开配置，不切走猜你喜欢。
- 工作后：用三元渲染切到 `<AgentWorkflow>`，此后运行中、出结果、点停止、清空重来、开启新一餐、修改筛选、切换 live/demo 都保持 Agent 工作流；不因回到 idle 而恢复猜你喜欢。
- 重置时机：彻底刷新/关闭重进网页（组件重新挂载，`useState(false)`）后再次显示猜你喜欢。没有人工清除浏览器存储的逻辑，因为根本没存。
- 识图是独立入口：它的进度/卡片仍在上方识图区展示；开始识图也会让下方工作流槽位永久替换为 Agent 工作流，等待文字 Agent 后续开始，避免“正在工作但下方还显示猜你喜欢”的矛盾。

### 13.2 验证（生产构建后 Playwright 真实页面，mock 登录/个人 API/SSE 延迟）

| 步骤 | 猜你喜欢 | Agent 工作流 | 状态 |
|---|---|---|---|
| 首次进入 `/` | 显示（真实 `/api/personalized`，6 张卡） | 不显示 | 空闲 |
| 提交文字需求、SSE 尚未返回 | 消失 | 显示 | `state-working` |
| SSE 返回确切方案 | 不显示 | 保持显示 | `state-exact`，结果出现 |
| 点清空重来 | 不显示 | 保持显示 | `state-idle`，结果消失 |
| 切到 demo | 不显示 | 保持显示 | `state-idle` |
| 刷新重进 | 再次显示 6 张卡 | 不显示 | 空闲 |
| 新页面，仅开始识图（请求延迟中） | 消失 | 显示 | 识图进度仍在；工作流 `state-idle`（Agent 本身尚未开始） |
| 识图完成 | 不显示 | 保持显示 | `vision-result` 出现 |
| 识图页刷新重进 | 再次显示 | 不显示 | 空闲 |
| 手机 390px 游客首次进入 | 显示 6 张卡 | 不显示 | 2 列网格，`scrollWidth==innerWidth`，无横向溢出 |

流程结束浏览器存储键核对：`localStorage=["campus-bites:cart:v1"]`、`sessionStorage=[]`（购物车是既有功能；未新增任何持久化键）。

截图：[首页空闲猜你喜欢桌面版](home-idle-picks.png)、[手机版](home-idle-picks-mobile.png)。

验证命令：`tsc --noEmit` 0；Vitest 41 文件 / 355 项通过；生产构建成功；首页 HTTP 200。

### 13.3 提交后自动滚动到工作流

- 用户点「帮我决定」（或 Ctrl/Cmd+Enter 触发同一提交）并通过文本、登录、个人 API 配置检查后，递增 `scrollToWorkflowRequest`；效应在 React 完成本次渲染后调用 `workflowAnchorRef.scrollIntoView({behavior: smooth, block:"start"})`。首次点击会先完成“猜你喜欢 → Agent 工作流”的切换再滚。
- 外层 `.agent-workflow-anchor { scroll-margin-top: 18px; }`，避免贴边；尊重 `prefers-reduced-motion: reduce`，此设置下用即时滚动。
- 每次实际开始的提交都会滚，包括工作流已存在时再次滚回顶部提交；登录/配置未通过而只弹提示时不滚。识图找菜是独立入口，不触发这个文字提交滚动。
- Playwright 实测（mock 登录/API + 延迟 SSE）：桌面 1500×850 点击后滚动从 y=0 到页面底部最大 y=558，工作流完整可见，运行中与完成后都保持；滚回顶部第二次提交再次到 y=558（请求计数2）。手机390×844 y=0→1090，工作流可见，再次提交同样滚。无 page error。
- 回归：`tsc --noEmit` 0；Vitest 42文件/361项通过；生产构建成功并已重启服务。
