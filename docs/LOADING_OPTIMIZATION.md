# 首页加载优化记录（2026-12-25 凌晨）

## 1. 改动前独立备份

- 基线提交：`e0c488c9ab3837378861fa75f79264f62273b504`（`e0c488c fix(agent): prioritize verified combo meals and stop blind cheap-card padding`）。
- 本地 Git 标签：`backup-before-loading-opt-20261225-032459`，指向该提交。
- 独立全历史 Git bundle：`C:\Users\sen0724\Desktop\CZB_101\guoSaiV001\_backups\campus-bites-personalized-before-loading-opt-20261225-032459.bundle`，36MB。
- SHA-256：`83c2d185e167833010ab1ae4307c8c6815f55a9fc543a83fa243bc9729249fc3`；同目录 `.sha256` 文件保存。
- `git bundle verify`：`The bundle records a complete history.` 备份包含 `master`、当前功能分支、省赛基线和全部历史，可用于克隆/恢复。
- 备份时工作区干净；`master`、省赛基线未动。此次优化不动 CloudBase/菜单数据。

## 2. 基线测量（优化前）

工具：Playwright + 已安装 Chrome headless，生产 `next start` on `127.0.0.1:3001`，新 browser context、关闭 HTTP cache、viewport 1500×1000、DPR1。冷测模拟 Slow 4G（下行1.6Mbps、上行750kbps、延迟150ms）＋ CPU 4×；重复3次取中位数。资源数据来自 Resource Timing（`transferSize`，含响应头），LCP/CLS来自浏览器 PerformanceObserver。数值是本次本机测量，不代表其他网络环境绝对值。

基线发现最大问题不是 JS 执行，而是**首页空闲态下载了两份几乎没人用的全量大 JSON**：

| 请求 | 传输 | 用途/问题 |
|---|---:|---|
| `/api/stores?mode=live` | 188.6KB | `CartProvider` 挂载即拉全量16店铺及所有菜单；首页空购物车根本不需要 |
| `/api/menu?mode=live` | 185.7KB | `AgentPlanner` 只为得到食堂下拉的两个名字，却拉253道菜全部字段 |
| 6张猜你喜欢原图 | 610KB | 原图720×1599等手机竖图，卡片只显示约262×132；前四张各100–159KB |

## 3. 实际修改（4个文件，21行新增/8行调整级别的小改）

1. **`components/cart-provider.tsx` — 店铺目录按需加载**
   - 只有以下条件才请求 `/api/stores`：购物车已恢复且有商品；或当前路由是 `/browse`、`/stores`、`/shop`、`/checkout` 等确实需要目录的页面。
   - 空闲首页（`/`）空购物车不请求；一旦在首页整套加入/已有本地购物车商品，`lines.length>0` 使 effect 触发，购物车仍能显示店铺、菜品、预估和结算入口。
   - `/browse` 等页面即使空购物车仍照旧加载，避免优化破坏店家总览/结算。

2. **`app/api/menu/route.ts` + `components/agent-planner.tsx` — 轻量食堂元数据**
   - `/api/menu?mode=live&meta=1` 只返回 `{mode,dbConfigured,aiConfigured,canteens}`；无 `items`。
   - 首页只为食堂下拉取名称，改用该模式。完整 `/api/menu?mode=live` 保持原样，猜你喜欢、经典版、加购重验等仍使用完整数据。
   - curl实测：meta响应 **99字节**；full响应 **189,843字节**。前者仍会在服务端读菜单汇总canteens，但客户端不再下载185KB JSON。

3. **`components/personalized-picks.tsx` — 真实菜品缩略图按需优化**
   - live 推荐图片改用 `next/image`：`width=360 height=248 sizes="(max-width:800px) 45vw, 280px" quality=72`，Next按实际视口返回响应式 WebP/压缩图（本次DPR1选择384px宽，Next内部q=75）。
   - `mode="demo"` 或 `/demo-food/` 的少量通用素材继续 `unoptimized`，不浪费优化请求。
   - 原图文件未删除/未覆盖；详情页等仍可用原图。Next优化图首次按需生成并缓存，冷测已包含首次生成时间。

没有改：推荐算法、AI调用、菜单内容、排序规则、Agent流程、认证。没有新增依赖。

## 4. 优化前后对比

| 指标（冷测 Slow4G+CPU4×，中位数3次） | 优化前 | 优化后 | 变化 |
|---|---:|---:|---:|
| 首屏 FCP | 1128ms | 1124ms | 基本不变（LCP元素是H1文字） |
| LCP | 1128ms | 1124ms | 基本不变 |
| DOMContentLoaded | 1122ms | 1103ms | 约 -19ms |
| load 事件 | 1721ms | 1749ms | +28ms，噪声范围/无明显改善 |
| 页面初次网络完成探测 wallMs* | 9138ms | 5141ms | **-3997ms（-43.7%）** |
| 主线程长任务合计 | 178ms | 194ms | +16ms，无改善结论 |
| CLS | 0 | 0 | 无布局偏移 |
| 资源数 | 37 | 37 | 6个原图换成6个优化图 |
| **总传输量** | **1230KB** | **384KB** | **-846KB（-68.8%）** |
| JS 传输 | 200KB | 206KB | +6KB（next/image 客户端） |
| CSS 传输 | 29KB | 29KB | 不变 |
| API fetch 传输 | 390KB | 17KB | **-373KB（-95.6%）** |
| 猜你喜欢图片传输 | 610KB | 133KB | **-477KB（-78.2%）** |

\*wallMs = 从 `goto` 到选择器出现、`networkidle` 再固定等待1.2s后的探测总耗时；包含固定等待和轮询，不能当标准 LCP/TTI。本机 fast local 下基线/优化后探测 wall 都约2.17–2.19s，固定等待占多数，优化收益主要在冷缓存/慢网络。

其他直接证据：

- 优化前冷测 `/api/stores?mode=live` 5225ms、185.7KB，`/api/menu?mode=live` 5198ms、185.7KB；优化后首页 API 只剩 `/api/menu?mode=live&meta=1`、auth/session、personalized 等，stores 请求消失，fetch总量16–17KB。
- 6张推荐图冷测单个请求从约4.2–4.9s、100–159KB，降为约0.6–0.9s、14–33KB；全部 `complete && naturalWidth>0`。
- 桌面/手机截图显示三列/两列布局与裁剪正常，无横向溢出；原图未改。

## 5. 功能验收避免“优化坏了”

Playwright真实生产页面（游客真实首页/API）：

- 空闲首页请求只有 `/api/menu?mode=live&meta=1`、`/api/auth/session`、`/api/personalized`（另有静态资源）；**没有 `/api/stores`**。
- meta响应 keys 只有 mode/dbConfigured/aiConfigured/canteens，canteens `["本部南区","本部北区"]`，没有 items。
- `/browse`：仍请求 `/api/stores`，页面显示 **16 个窗口**，无加载错误。
- 首页预置本地购物车1件真实菜品后重载：请求 `/api/stores?mode=live`，FloatingCart显示 `购物车 · 1`；打开面板显示真实店铺「匠心卤.热卤拌饭」、菜品「青椒肉丝饭」、¥14、数量1、预估¥14、去结算/清空，`待核对菜品`未出现。
- 390×844：猜你喜欢仍2列，6张图全部完成加载，无横向溢出。
- `tsc --noEmit` 退出0；Vitest **42文件 / 363项通过**；生产构建成功并重启，首页 HTTP200。

## 6. 回滚

- 快速回退本次优化：`git revert <optimization commit>`。
- 完整恢复优化前检查点：标签 `backup-before-loading-opt-20261225-032459` 指向 `e0c488c`；或从上述独立 bundle 克隆。
