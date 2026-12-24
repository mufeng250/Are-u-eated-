> **当前版本使用账号自带API。** 登录后打开左下角“我的 API”，填写自己的平台、模型和密钥。普通用户推荐不再使用服务器共享密钥；后台图片识别仍由维护者配置。运行地址为 http://127.0.0.1:3001 ，升级先执行 `npm run ai-settings:init`。详细说明见 [用户自带API](docs/USER_API.md)。下方较早版本的共享AI说明仅作为维护历史。

> **本副本已加入个人喜好推荐（2026-11-17）。** 默认预览地址为 http://127.0.0.1:3001 ，支持首页猜你喜欢、账号历史排序、关闭及重置。配置、迁移、校准清单和验收范围见 [个人推荐说明](docs/PERSONALIZATION.md)。下文保留此前版本说明，其中旧本地端口3000请改用3001。

# 今天吃什么 · 日常食事

面向日常就餐场景的吃饭决策网站。Next.js 16、React 19、TypeScript、Tailwind CSS；服务端支持 CloudBase PostgreSQL / 文档数据库、私有云存储与 BotCF AI。保留红白界面、手机布局、收藏与历史。

## 本地运行

需要 Node.js 20.9+ 与 npm。首次运行 `npm ci`，然后 `npm run dev`，访问 http://127.0.0.1:3000 。也可双击 `start-local.cmd`。已有 `.env.local` 时不要覆盖它。

新下载的源码包不含真实凭据：先复制 `.env.example` 为 `.env.local` 再填写。所有密钥都只由服务端读取，不设置 `NEXT_PUBLIC_`。管理员口令与会话密钥必须分别使用至少 32 位随机值；可用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 各生成一次。管理员入口 `/admin`。

当前本机已接通上海 CloudBase PostgreSQL 环境：文字使用 DeepSeek `deepseek-flash / chat`，图片使用 BotCF `gpt-5.6 / responses`。云端已初始化两个业务表、原子确认函数、访问限制和私有存储桶；120 样网络历史示例（含饮品、甜品和粥）已经入库。正式校园菜单仍为空，等待真实资料人工导入。点击“体验示例”可实际调用 AI，未配置 AI 的新安装则明确使用规则筛选。

## CloudBase 初始化

1. 在腾讯云 CloudBase 控制台创建环境。先确认数据库类型：PostgreSQL 环境设置 `CLOUDBASE_DATABASE_MODE=postgres`，传统文档数据库设置为 `document`。当前本地使用 PostgreSQL。两种环境的数据、身份接口与存储接口不能混用。
2. 在本地 `.env.local` 填入 `CLOUDBASE_ENV_ID` 和该环境的服务端 `CLOUDBASE_APIKEY`，并用 `CLOUDBASE_REGION` 指定控制台显示的地域，例如上海为 `ap-shanghai`。也兼容 `TENCENTCLOUD_SECRETID`、`TENCENTCLOUD_SECRETKEY` 成对的服务端 CAM 凭据。API Key 优先；不要把凭据放入前端或仓库。
3. 执行 `npm run cloudbase:init`。PostgreSQL 模式会通过服务端 SQL API 执行 `cloudbase/postgres.sql`：创建 `menu_items`、`menu_imports` 两表（`id` 主键＋`data` JSONB 菜单/批次内容）、索引及原子确认函数，启用 RLS，撤销匿名和普通登录角色的表/函数访问；文档模式创建两个同名集合。
4. PostgreSQL 模式自动创建非公开 `menu-sources` 桶，并添加只限制此桶的 RLS 限制策略，拒绝匿名和普通用户访问原始资料。已有同名公开桶会报错，不会擅自改变已有桶。传统文档模式需在控制台手动将集合及云存储设为仅管理端访问，初始化脚本不会修改传统模式访问规则。
5. PostgreSQL 索引由初始化 SQL 创建。传统文档模式如提示缺少索引，为 `menu_items` 创建 `dataset` 升序、`verified_at` 降序组合索引；为 `menu_imports` 的 `created_at` 降序查询创建对应索引。
6. 执行 `npm run cloudbase:check`，实际写入并读取临时诊断记录、上传并下载临时文件，最后清理。检查只输出状态与简要原因，不输出密钥。规则测试和服务端读写检查是两项独立验收。
7. 执行 `npm run cloudbase:seed` 将 120 样历史示例保存到 `dataset=demo`。脚本可重复运行，跳过已存在菜品，不触碰 `live` 校园数据。重启本地服务。

已配置 CloudBase 后不再回退本地示例；云端未初始化时提示维护者初始化。服务异常明确报错。原 Supabase 接口和初始化 SQL 已移除。

官方参考：[PostgreSQL 连接](https://docs.cloudbase.net/database/postgresql/connecting-to-postgresql)、[管理员 SQL 接口](https://docs.cloudbase.net/en/http-api/pgdb/exec-pgsql)、[PG 云存储及权限模型](https://docs.cloudbase.net/storage/pg/introduce)、[传统 Node.js 接入](https://docs.cloudbase.net/quick-start/frameworks/nodejs)。PostgreSQL 数据接口使用服务端 HTTP API，存储使用 `@cloudbase/js-sdk`；传统模式仍使用 `@cloudbase/node-sdk`。

## BotCF AI

默认地址 `https://botcf.com/v1`。在 `.env.local` 配置 `AI_API_KEY`。文字和视觉分别支持 `*_MODEL`、`*_PROTOCOL`、地址与密钥；视觉密钥留空时复用文字密钥。协议为 `chat`、`responses` 或 `auto`。支持 Responses 事件流，也处理未正确标注 content-type 的事件流。

运行 `npm run ai:check`：先读取令牌可见模型，再按 `gpt-5.6`、`claude-opus-4-8`、`gemini-3.1-pro` 顺序测试 JSON 文字输出和真实图片识别，每次最多六次小规模生成请求（可能消耗额度），成功配置写入 `.env.local`。已有配置优先参与测试。可用 `npm run ai:check -- --vision-only` 仅检查图片。管理员页面也有检查按钮，但不写配置文件，且限流五分钟一次。可用模型会因令牌权限而异，失败不会冒充成功。

需求解析 → 菜单确定性过滤 → AI 选择候选 ID → 服务端校验 ID → 返回数据库中的价格、位置和来源。推荐理由显示匹配事实，不暴露模型内部推理。无预算追问，无匹配不擅自放宽；食材不明时不承诺满足过敏或忌口，未知辣度不匹配明确辣度要求。`engine` 表示该响应是否实际调用 AI，`mode` 单独表示网络示例或校园数据。

官方参考：[接口地址](https://clear.botcf.com/about)、[模型分组](https://docs.botcf.com/guides/model-groups/)。

## 菜单导入工具

登录 `/admin`，在“表格导入”和“照片识别”中选择入口，默认导入真实校园菜单，也可明确选择网络示例。

- 表格入口可下载 XLSX 或 UTF-8 CSV 模板；列为菜名、食堂、窗口、价格、辣度、食材、来源链接、资料日期。每批最多 50 行、文件最多 4 MB。只读取 XLSX 第一张表；保留表头，不合并单元格，不使用公式。CSV 必须使用 UTF-8 编码。
- 菜名与食堂必填。未知价格留空，有价格时填大于 0、最多 500 的单份人民币数值。窗口可空；辣度可空或填不辣、微辣、辣味；食材用逗号分隔；来源为完整 http(s) 链接；日期为 YYYY-MM-DD。不要猜测食材或价格。
- 照片支持 JPEG、PNG、WebP，服务端处理后调用视觉模型。模糊或不完整信息需手工补充；未配置视觉模型时不会生成虚假识别结果。
- 两个入口共享可编辑校对表，逐行显示错误与同批重复；有错误时禁止确认。可增删行，修改后重新校验。同一数据集内以规范化“菜名＋食堂＋窗口”判断重复，默认跳过已有记录，也可明确选择更新。
- 原文件保存在云存储；登录后的 `/api/admin/source/:id` 代理读取，不返回公共文件地址。校对修改保存在当前页面，刷新会恢复最初草稿，确认前请完成修改。
- 确认在 CloudBase 事务内保存全部菜品并改变批次状态；重复提交返回冲突。任何写入失败整批回滚；草稿仅在导入集合，不参与推荐。

## 菜品详情与口味评价

推荐、收藏和历史中的菜品图片或名称可进入 `/dishes/[id]?mode=demo|live`。返回时恢复原推荐与筛选条件。详情展示菜品资料、点赞 / 点踩人数、已审核口味标签及个人选择。推荐卡片保留来源与核实标识，右侧展示最多三个热门口味标签，按不同账号人数排序；暂无反馈时不填充虚假票数。

每个账号每道菜只有一个当前点赞或点踩状态，再次点击取消，二者互斥。标签每道菜最多选择三个，需点击“提交口味评价”保存。预设和已通过审核标签即时统计；新标签为待审核状态，仅本人可见。维护者登录 `/admin` 后在“口味标签审核”中通过、拒绝或合并标签。合并时同一个账号对同义标签只计一次。主观评价不覆盖已核实的辣度或食材信息，不用于放宽过敏限制。

已有环境升级执行 `npm run feedback:init`，仅增量创建反馈、标签、投票和用户会话表及相应函数、权限。新环境执行 `npm run cloudbase:init` 会一并初始化。反馈模块使用当前 CloudBase PostgreSQL；文档模式或未配置云端时详情为只读状态。

### 邮箱验证码登录

首页与菜品详情共用可收起侧边栏：左上角按钮或 `Ctrl+Shift+\` 切换，桌面收起后保留图标与左下角头像，手机使用抽屉。展开状态保存在当前浏览器。左下角账号入口支持邮箱登录、查看当前账号和退出，详情页右上角不再重复放账号按钮。

1. CloudBase 当前环境进入“身份认证 → 登录方式”，开启“邮箱验证码登录”及“账号密码登录”，优先开启平台“邮件代发”；使用自有邮件服务时按控制台配置 SMTP。
2. 邮件模板需包含验证码变量 `{{.VerificationCode}}`。本站使用6位验证码，不使用魔法链接。
3. 配置 `.env.local` 中的 `CLOUDBASE_ENV_ID`、`CLOUDBASE_DATABASE_MODE=postgres`、服务端 `CLOUDBASE_APIKEY`，以及至少32位随机 `SESSION_SECRET`。已有配置保留，勿覆盖或发布真实凭据。
4. 左下角账号入口提供“密码登录”和“验证码登录”，账号使用邮箱。未注册邮箱必须进入“验证邮箱注册”，填写验证码并设置密码，成功后自动登录；验证码登录不再自动创建账号。密码8～64位，包含大小写字母、数字和特殊字符，不含空格。原有验证码账号可通过“设置／找回密码”验证邮箱并设置密码，不会新建账号或丢失评价。

密码交由 CloudBase 验证和保存，本站不存储密码；密码登录和验证码登录使用同一套90天会话。验证码挑战与用途绑定，注册、登录和重置不能互换。重置密码后撤销该用户本站旧会话，需重新登录其他设备。`POST /api/auth/password` 接收邮箱及密码；`POST /api/auth/code` 接收邮箱及 `intent=login|register|reset`；`POST /api/auth/verify` 接收同用途的 `intent`、6位 `code`，注册及重置还必须提供 `password`。所有身份写接口校验来源、限制频率，不向浏览器返回 CloudBase 令牌。相关协议参照 [注册接口](https://docs.cloudbase.net/http-api/auth/auth-sign-up) 与 [账号密码登录](https://docs.cloudbase.net/en/authentication-v2/method/username-login)。

邮箱请求由本站服务端通过 CloudBase 官方 Auth HTTP API 转接，不需要在浏览器初始化 CloudBase SDK 或配置公开 Key。管理 Key 不下发；CloudBase 用户令牌加密保存在服务端会话表，浏览器只持有 HttpOnly 随机会话 Cookie。普通用户 Cookie 和本站服务端会话期限为90天，有效用户读取账号状态时同步续期；失效会话不会续期。用户与管理员会话相互独立，管理员口令会话仍为8小时，邮箱验证码仍为10分钟。访问令牌过期会尝试刷新，失效时要求重新登录，退出会撤销本站会话。更换 `SESSION_SECRET` 会使现有用户会话失效。

90天是本站 Cookie / 会话的保存期限，不会绕过 CloudBase 的令牌验证；长期不访问导致上游刷新令牌过期、账号会话被撤销等情况仍需重新登录。CloudBase 上游令牌期限见 [Token 管理](https://docs.cloudbase.net/authentication-v2/auth/token)。

验证码有效期10分钟，重发间隔60秒；本站及 CloudBase 均限制发送和验证频率。未配置邮件服务、验证码错误、限流或网络故障会显示实际错误，不模拟发送或登录。若 CloudBase 触发额外图形验证，本站明确提示稍后重试或联系维护者，本轮不包含图形验证码组件。

公开详情与统计接口：`GET /api/dishes/:id?mode=…`、`POST /api/feedback/summary`。用户会话接口：`POST /api/auth/code`、`POST /api/auth/verify`、`GET/DELETE /api/auth/session`。个人反馈使用 `GET/PUT /api/dishes/:id/feedback?mode=…`，由服务端解析用户会话；管理员审核使用 `GET/POST /api/admin/tags`。推荐卡片新增可选 `feedbackSummary`，兼容原有收藏和历史记录。

官方参考：[邮箱验证码](https://docs.cloudbase.net/authentication-v2/method/email-login)、[发送验证码](https://docs.cloudbase.net/http-api/auth/auth-send-verification)、[用户登录](https://docs.cloudbase.net/http-api/auth/auth-sign-in)。

## 演示资料

120 样演示商品取自上海立信会计金融学院公开的 [2022–2023 学年新苑食堂二楼价目表](https://www.lixin.edu.cn/gk/xxgklm/hqbz/hjstgl/116666.htm)，资料发布日期 2022-09-21。保留原有30道商品，并扩充到120样、7个窗口：鸡公煲12样、茄汁面29样、水饺15样（15只/份）、糖水粥铺31样、川湘荟10样、极速快炒11样、DIY砂锅鱼粉12样。糖水粥铺含奶茶、奶昔、果汁、酸梅汤、甜品和粥；有M/L差价的18样统一选择中杯M，名称及份量明确标注，未公布容量不补写毫升数。没有匹配照片的新品使用占位图。这是其他高校历史资料，不代表本地菜单、当前价格或库存。来源链接和日期随菜品保留。采集核对日期不等于价格更新日期。

三张食物分类示意图来自 Pexels，遵循其 [使用许可](https://www.pexels.com/license/)；标明“示意图，非窗口实拍”，并非对应菜品照片。作者与原始链接见 `public/demo-food/credits.json`。无匹配图片时使用占位图。价格和照片不推导未经验证的配料、辣度或营养数据。

## 接口与验证

公开接口：`GET /api/menu?mode=live|demo`、`POST /api/recommend`。
管理员接口：`/api/admin/session`、`/imports`、`/imports/template?format=xlsx|csv`、`/imports/preview`、`/recognize`、`/confirm`、`/source/:id`、`/health`。写接口校验来源，管理接口校验 HttpOnly 签名会话。

```powershell
npm run typecheck
npm test
npm run build
npm run feedback:init
npx tsx scripts/feedback-smoke.ts
node scripts/smoke.mjs
npx tsx scripts/admin-smoke.ts
npx tsx scripts/cloudbase-pg-smoke.ts
# 以下可选测试实际调用视觉模型，会消耗额度；诊断记录和文件在结束时清理
npx tsx scripts/import-http-smoke.ts --vision
```

HTTP 冒烟检查默认避免付费模型调用；如需真实业务推荐测试，可显式 `node scripts/smoke.mjs --ai`。自动化与外部服务实测范围见 `VALIDATION.md`，演示顺序见 `DEMO.md`。

当前 Windows 环境遇到 Turbopack 的 CSS 子进程异常，生产构建默认使用 Next.js 官方支持的 `--webpack` 路径，已验证通过；开发预览继续使用现有服务。

## 后续部署到 Vercel

导入本项目，使用 Next.js 预设，填写与本地对应的服务端环境变量，将 `SITE_URL` 改为部署后的准确 HTTPS Origin。不要上传 `.env.local`。先完成 CloudBase 私有访问规则与真实读写检查，再验证线上上传和推荐。腾讯云地域、Vercel 网络连接和执行时长需用实际部署验证；目前限流为单实例内存，公网开放前应配置平台限流。Node SDK 在服务端运行，不需要浏览器 CloudBase 登录。

源码包排除 `.env.local`、依赖、构建缓存；解压后重新安装依赖、填写自己的配置。

在 PowerShell 运行 `powershell -ExecutionPolicy Bypass -File scripts/package-source.ps1` 可重新生成上一级目录的源码压缩包，并检查是否意外包含本地凭据。若本机 PowerShell 中 `npm` 指向损坏的全局脚本，可将命令中的 `npm` 改为 `npm.cmd`。

## 店家总览与演示点餐（2026-10-27）

侧边栏新增“店家总览”和“我的订单”。总览按现有“食堂＋楼层／窗口”分组，支持食堂及店家／菜名搜索；网络示例和校园菜单分开。推荐卡片的加号进入对应店家并定位菜品，不会直接加购。未知窗口、未知价格或已移除菜品不能结算。

购物车保存在当前浏览器，支持多店分组、单店结算、数量修改、删除及清空。桌面右下角浮窗，手机底部入口打开抽屉；管理页与登录弹窗不显示购物车。游客可加购，结算需沿用现有账号登录。演示支付成功后只清理本次购买数量；查看旧订单不会重复扣减购物车。未支付订单可继续演示支付或取消，支付后不再取消，不实现退款。

自取展示食堂窗口，演示配送费为0。配送按用户最后确认，只填写楼栋和房间号，固定200分（¥2）演示配送费；不采集姓名、电话和完整地址。本轮全部为演示订单：不会实际扣款，不向商家或骑手发送通知，不模拟接单、库存或送达时间；校园菜单也不会开启真实收款。

### 初始化与接口

在已配置的 CloudBase PostgreSQL 环境运行 `npm run orders:init`，增量执行 `cloudbase/orders.sql`。新增订单与订单明细表、用户幂等约束及原子建单函数，匿名和普通用户无直接表访问权。已在当前本地环境完成初始化，不需要重复配置数据库。其他环境部署前仍需执行迁移。`npm run orders:check` 使用临时测试用户标识验证真实数据库并发及权限，并按精确用户ID清理临时订单。

- `GET /api/stores?mode=demo|live`：店家列表及现有菜品；`GET /api/stores/[id]?mode=...`：店家菜单及已公开口味统计。
- `/shop/[dishId]?mode=...`：按真实菜单解析所属店家，跳转并定位菜品。找不到菜品时回总览提示。
- `POST /api/orders/quote`：按菜品ID、数量、店家、模式和取餐方式重新计价，返回整数分金额与确认指纹。配送仅接收 `delivery:{building,room}`，自取不接收地址。
- `POST /api/orders`：接收同样的结算信息、`quoteId` 和 UUID `idempotencyKey`；重新核验后事务建单，身份与金额不能由客户端指定。菜单及价格在事务中再次校验；价格变化必须重新确认。
- `GET /api/orders?mode=...`：当前用户最近100笔订单摘要，不含配送地址；`GET /api/orders/[id]`：所属账号的订单快照及楼栋、房间号。
- `POST /api/orders/[id]`：`{action:"pay",confirmDemo:true}` 确认模拟支付；`{action:"cancel"}` 取消待支付订单。操作校验来源和身份，原子状态更新使重试幂等，支付与取消互斥。

所有订单请求不缓存；不记录地址或订单请求正文到日志。地址只存服务端订单快照，不写入浏览器持久化购物车。源码包排除真实凭据。

## 自定义套餐与真实处理进度（2026-10-27）

首页默认“单品推荐”，可以切换“套餐推荐”。用户按主食、配菜／小吃、饮品、汤、甜品设置各类0～6份、合计1～6份，初始主食1份＋饮品1份。预算为整套商品合计，不含配送费；可以跨店搭配，结算继续按店分别进行。同一商品允许多份，数量会合并，最多展示3套。

游客可临时调整组成；登录后可命名保存、读取、修改、删除，账号最多10个私人预设。保存的是组成，不固定具体菜品。返回推荐页和历史记录保留当次组成与结果快照；查看历史不会自动覆盖账号预设。不同账号的预设展示会清空并重新读取。

套餐只使用已分类且有价格的确认菜单。现有120样历史示例已人工整理用途分类；煲、水煮菜等没有明确含饭的商品归入配菜／小吃，不冒充含饭主食。分类不是食材、辣度或过敏信息核实。旧菜单没有用途分类时视为待分类，不参与套餐。维护者可在导入校对表选择分类；新版XLSX/CSV模板新增可选“套餐用途”列，旧表格仍可使用。

AI只对服务端生成的合规候选套餐排序，服务端负责商品、数量、分类和整数分计价。预算不足或缺少类别时说明原因，并在有主食备选时单独展示“仅主食备选”；需要用户明确改用主食组成，不偷偷降低模板数量。无可用组合时不会放宽忌口、过敏或食堂限制。套餐标注“AI／规则搭配，非商家优惠套餐”，不生成优惠价。整套加入前重新核对菜单；任何商品移除、改价或购物车超限都整套失败，不部分加入。

推荐请求由服务端实时返回“理解需求、筛选菜单、搭配／挑选、核对价格、完成”阶段。前端不显示虚构百分比、耗时估计或模型内部推理。可取消、重试，断流不会作为成功结果，旧结果保留并标注为上次推荐。取消时尽可能中止上游AI调用，并忽略迟到响应。

### 初始化、接口与验收

- 运行 `npm run meals:init`：执行 `cloudbase/meals.sql`，创建仅服务端可访问的私人预设表与限额事务函数，为现有示例补分类。只填充待分类示例，不覆盖维护者已设分类、价格、ID、评价、订单或校园数据。本机已完成。
- `/api/meal-presets`：GET列表、POST创建；`/api/meal-presets/[id]`：PATCH修改、DELETE删除。写入体为 `{name,composition:{main,snack,drink,soup,dessert}}`；ID和归属由服务端会话决定。
- `/api/recommend`：新增 `recommendationType=single|bundle`、`composition`、`seenBundleIds`；旧请求默认单品。普通请求返回JSON；请求头 `Accept: text/event-stream` 返回 `progress`、`result`、`error` 事件。套餐结果增加 `bundles`，仅主食备选为 `mainOnlyBundles`，不混入单品列表。
- `npm run meals:check` 验证真实CloudBase预设与菜单；`npm run meals:check -- --ai` 额外执行一次真实AI套餐与进度流测试。临时预设会按独立测试用户ID清理，不打印凭据。
- `npm run meals:browser` 使用安装在本机的Chrome，通过Playwright Core启动独立无头会话，检查桌面和390px手机页面。此脚本对账号和AI响应使用明确的测试夹具，不代表真实登录或真实模型调用；真实服务由上一条脚本分别验证。截图保存在 `artifacts/`，不进入源码包。服务器默认 `http://localhost:3000`，可用 `TEST_URL` 指定本地地址。

Windows开发预览和生产构建统一使用Webpack，避免本轮浏览器验收发现的Turbopack连续热重载。运行方式仍是 `npm run dev`；本轮不进行公网部署或真实支付。
