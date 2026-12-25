# 新版 Agent 多方案与方案级卡片

> 2026-12-25 实现并上线。目标：恢复旧版“通常给 3 套卡片式方案”的体验，同时保留新版取证、严格法官、折中披露和真实菜单约束。优先顺序：**现成套餐 ＞ 同店散件 ＞ 跨店散件**。

## 1. 旧版哪些被复用

- 旧 `lib/recommendation.ts` 的 bundle 流程：确定性候选 → AI 只从候选选/排 → 程序补到最多3 → `BundleRecommendation[]` → 方案级卡片。
- `lib/bundle-engine.ts` 的 `sameStoreCandidates(...,scope="store")` 与 `bundleCandidates` 用于枚举结构合规候选；`materializeBundle` 的旧卡片信息（整套价、窗口/区域、逐项菜品）作为设计参考。
- **不复用**旧推荐硬筛：`filterMenu` 要求 `ingredients_verified`，当前 live 已核实配料仍为0，直接套用会重现过敏0候选bug。
- **不复用**旧自提 `scope="area"` 冒充同店：旧自提可能同层跨窗口。新版 tier1 严格要求同一真实店铺/窗口；同一食堂同层不同店属于跨店档，只是档内排序更靠前。
- 旧 `result.strategies`（另外 N 种走法）本次未作为独立紧凑区恢复；多套主方案已用方案卡呈现。

## 2. 候选工厂 `lib/agent/plan-candidates.ts`

输入：新 Agent 的 `eligibleCards`（已验证分类单品的可规划池、已核实组成的套餐、有已知价格、非加料）；composition、预算、取餐方式。语义约束（辣度、过敏、忌口）**不在此硬筛**，保留给 AI 选择与严格法官逐套判断，避免无核实配料时把池子清零。

输出 `BundlePlanCandidate[]`，稳定排序：

1. `ready_combo`：一份 `combo_verified=true` 的套餐且 `combo_parts` 与请求组成逐类份数完全相等，预算内；
2. `same_store`：全部来自严格同一 `location` 的单品现搭，组成完整、总价≤预算；
3. `cross_store`：真正跨 ≥2 店铺；档内先少窗口、自提再少区域、再价格。低价跨店不能越过有现成套餐或同店 exact 候选。

真实 live 当前已核实现成套餐仅 `套餐5：劲脆鸡腿堡+薯条+可乐` ¥13（main1+snack1+drink1，卡士多汉堡）；demo 为0，所以大多数情况是 second tier 同店散件，只有不够时第三档补位。

去重按候选实际菜品组合 ID；每档候选限量、总返回最多32，模型 prompt只展示前20，避免上下文爆炸。

## 3. Agent 协议与核验 `lib/agent/{types,loop,prompts}.ts`

- 新动作 `final_plans`：
  ```json
  {"action":"final_plans","note":"短摘要","planIds":["candidate:真实候选ID"]}
  ```
  仅 bundle。`payload.planCandidates` 提供 `id/rank/tier/tierLabel/totalYuan/items/stores`，AI 结合用户原话、约束、饭规和证据选择最多3个不同候选；候选外ID反馈修正，不通过。
- 每套候选转成 proposal（菜品真实 ID/数量 + 从该菜证据卡真实 tag 中自动选引用），逐套跑 `judgeProposal` 严格法官：价格、预算、组成、分类/套餐来源、辣度、食堂/店、忌口/过敏、引用全部照旧。法官仍由确定性代码掌控。
- AI 选的候选若 strict 失败但 membership 通过且 advisories **只含** `INGREDIENTS_UNVERIFIED`，作为明确标注的 `partial` 折中卡保留，并各自生成 `compromise`（原因＋原需求/当前方案/差别）；其它违规（超预算、组成不符、辣度不符、明确忌口冲突）不会冒充可选方案。
- 程序从确定性顺序候选池自动补齐 exact 至最多3套；已选中的 exact 保持 AI 的偏好顺序，但最终按 tier 做词典序排序（同档 stable 保留 AI 顺序）。**不会用不安全 partial 自动凑数**。
- 预算冲突/过敏导致没有合适候选时，仍保留原 `compromise` 单套折中路径；若 AI 使用 `final_plans` 从候选里选了若干可接受的折中，则可给多张 partial 卡。没有足够合规候选时如实少于3套。
- 旧 `final`/`compromise` 单 proposal 协议保持兼容；其结果也包装为 `plans:[一个方案]`。旧 `/classic` 推荐接口完全未改。
- SSE trace：逐套发 proposal/judge（包括自动补齐被接受的方案），stats 的 modelCalls/toolCalls/judgeAttempts 等继续累计。

### 新结果契约（向后兼容）

`AgentPlanResult`：`id, rank, tier("ready_combo"|"same_store"|"cross_store"|"single"|"custom"), title, summary, items, totalCents, budgetCents, fulfillment, storeCount, stores, areaCount, areas, satisfaction, advisories, compromise, checks`。

`AgentResult.plans: AgentPlanResult[]`（1–3，已排序/去重/各自核验），旧顶层 `title/summary/items/totalCents/satisfaction/advisories/compromise/checks` 镜像 `plans[0]`，旧脚本/测试可读。AgentWorkflow 现在若任意 plan 为 partial，总体状态/徽章为含折中参考的琥珀态，即使首选是 exact。

## 4. 方案级 UI `components/agent-plan-cards.tsx`

- 总头部：`AI 为你找到 N 个方案`，说明按现成套餐＞同店散件＞跨店散件排序，统计 exact/partial 套数；总价不跨方案相加。
- 每套一张大卡：
  - `方案 N · 首选/可选/备选`；
  - tier徽章：`现成套餐·最省事` / `同店散件·一个窗口` / `跨店散件·需跑N个窗口`；
  - 绿色 `全部要求已核验` 或琥珀 `折中参考·未完全满足`；
  - 当前方案合计、预算差额提示、自提跨区域警告；
  - 每项：真实参考图、菜名、×数量、分类/子类、食堂档口、行价、配料未核实等 warning；
  - partial 卡内独立显示折中原因与三列表格（原需求/当前方案/差别影响），不再共用顶层一个面板；
  - `整套加入`：重新拉取当前菜单逐项校验 ID、价格、原始分类；有变化整套不加；通过后 `cart.addBundle` 一次加入并显示窗口结算提示；
  - 每套自己的取餐地图路线链接（取餐点未匹配时明确提示）；
  - 可展开该方案自己的法官 checks 与各菜 citedTags。
- 手机 ≤760px：卡片单列、菜品行单列、总价/标题同行缩放、导航按钮铺满换行；实测390px无横向溢出。
- 注意：加购重验针对真实菜单；Playwright mock登录环境无服务器 cookie，点击加购时 behavior埋点可能401，但购物车本地整套写入已验证成功。真实登录会话不受该 mock限制。

## 5. 验证

- `tsc --noEmit` 0；Vitest **42 文件 / 361 项通过**。新增 `tests/agent-multi-plan.test.ts` 6项：
  1. 工厂分档：¥13现成套餐 tier0 在 ¥20 同店散件前，¥9跨店最便宜仍排最后；去重。
  2. AI只选便宜跨店，程序补 ready/same 并按档排序，最终3套分别核验；顶层镜像首选。
  3. 只有2套真实存在时只给2套，不复制凑数。
  4. 过敏配料未核实：AI选的2套全部 partial，各自 compromise 原因/差别齐全，不自动补成 exact。
  5. 伪造候选ID被拒并反馈给模型重选。
  6. 旧 final 单方案仍兼容。
- 真实模型 `gpt-6-sol`，live：`20元以内，不辣，想吃饭配一杯喝的`（main1+drink1）：
  - 模型1次调用直接 `final_plans`；总法官核验4次（有候选未通过，随后补足）；最终 **3 套 exact same_store**（当前无符合该组成的 ready_combo，全部同店散件且无跨店补位）：
    1. `同店搭配·包子叔叔`：多汁烧麦＋豆奶 ¥4.5，1窗口；
    2. `同店搭配·玲珑坊`：鸡腿饭+2个菜＋矿泉水 ¥13，1窗口；
    3. `同店搭配·仕德乐汉堡炸鸡`：奶香馒头＋百事可乐 ¥5，1窗口。
  - 该真实调用途中有3次供应商超时重试，第4次恢复；最终成功。记录 [agent-multi-plan-example.json](agent-multi-plan-example.json)。
- 真实 demo 原截图预算冲突（main1+snack1+drink1，预算20不辣）：demo库没有能同时满足的结构候选（工厂池0），模型如实走旧 compromise 单套 partial；不硬造3套。说明多卡主要覆盖存在足够合规候选时，极端资源不足仍保留单折中。
- 生产构建成功，首页/`/classic`/`/map` HTTP均200；Playwright mock SSE（结果数据来自真实模型）验证桌面3张卡、标题/档位/状态/总价/行项/图片/整套加入/路线；混合2 exact+1 partial 时工作流转琥珀、partial卡内出现原因和 `INGREDIENTS_UNVERIFIED` 差异行；390px手机3卡无溢出。UI mock不代表重新调用真实模型。
- 截图：[桌面三方案卡](agent-multi-plan-cards.png)、[手机](agent-multi-plan-cards-mobile.png)。

## 6. 2026-12-25 修复：为什么“20以内，快餐西餐类”没出套餐

### 6.1 根因（两个叠加）

1. **第一档误排除了自带赠项的现成套餐**：首页默认 composition 是 main×1＋drink×1；唯一已核实的 `套餐5：劲脆鸡腿堡+薯条+可乐` 是 main×1＋snack×1＋drink×1。旧实现 Tier0 要求每个类别份数完全相等，法官也按完全相等判，导致这个¥13、预算内、明显最符合“西餐快餐”的现成套餐被排除。结果高中低三档只剩同店散件，看起来“又是散件”。
2. **AI 候选摘要只有不透明 dishId，没有菜名**：`promptViewForCandidates` 只给了 id/rank/tier/total/ids/stores。模型无法判断“西餐快餐”的软偏好，只能按规则；并且系统之前无论 AI 选了几套都从低价候选补到3套，于是把便宜的“奶香馒头＋百事可乐”这种同店但不符合西餐快餐语义的组合补成首选。

### 6.2 修复

- **已验证套餐可带额外赠项**：`plan-candidates.ts` Tier0 改为“已核实套餐覆盖全部所需类别（parts ≥ requested）”；如多出未请求的类别，需未被用户 `exclude` 排除。套餐摘要明确：“还包含套餐自带的额外份量（配菜／小吃多1份），合计¥13仍在预算内”。
- **`judge.ts` 同步有限放宽**：只有最终方案含已验证套餐 SKU 时，多出的类别才允许；缺少任一必需类别仍报 `BUNDLE_MISMATCH`，散件自行多加任何类别照样严格拒绝（新增回归测试）。
- **AI 候选摘要补全真实菜名**：每项现在包含 `name/category/spice/priceYuan/warnings`，候选顶层仍有 stores/tier/总价。Prompt 明确要求用菜名判断软偏好（西餐/快餐优先汉堡、卷饼、炸鸡等，不要把奶香馒头+可乐当首选）。
- **不再用便宜货覆盖 AI 的少选**：自动补齐仅用于替换 AI 已选但被法官拒绝的槽位，目标数量 = AI 本次实际选择的候选数（最多3），不是无条件填满3。模型认为只有2套合适就诚实给2套；prompt 仍鼓励确有2–3套合适时尽量选满。

### 6.3 真实模型复测（原提示词）

`gpt-6-sol` live，提示词 `20以内，快餐西餐类`，composition main×1＋drink×1：

1. **方案1 · 首选 · 现成套餐 · 卡士多汉堡**，`ready_combo` exact，¥13，包含 `套餐5：劲脆鸡腿堡+薯条+可乐` ×1；明确说明多出套餐自带薯条（配菜／小吃多1份）。
2. **方案2 · 可选 · 同店搭配 · 卡士多汉堡**，`same_store` exact，¥10，墨西哥鸡肉卷（不辣）＋百事可乐（中杯）。

本次2套都 exact、都是同一店铺、无跨店、无凑数；不再出现奶香馒头配可乐当首选。原始报告：[agent-combo-priority-example.json](agent-combo-priority-example.json)。

工厂只读核对：现成套餐唯一且排第一、严格法官 pass；候选摘要中 AI 可见“套餐5：劲脆鸡腿堡+薯条+可乐”和“墨西哥鸡肉卷”等真实菜名。真实模型调用2次阶段耗时6.1s/8.0s；最终 `modelCalls=1, judgeAttempts=2`。

### 6.4 回归

- `tsc --noEmit` 0；Vitest **42文件 / 363项通过**（新增2项：套餐自带赠项允许而散件多加拒绝；AI少选不被便宜货自动填满）。
- 生产构建成功；新服务已启动；Playwright mock SSE 使用本次真实模型结果渲染：第一张 `tier-ready exact` 首选，现成套餐·最省事¥13；第二张 `tier-same exact` ¥10卷+可乐；无横向溢出/页面错误。
