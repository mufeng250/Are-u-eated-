# 今天吃什么？｜维护交接

评审交付以 `v2.1.0` 标签为准，日常协作从 `main` 拉新分支。旧版基线是 `74d6e33`，可以用提交号查看当时的实现。[评审步骤](../README.md) · [技术索引](TECHNICAL-GUIDE.md)

## 配置测试环境

1. 克隆仓库，在项目根目录运行 `npm ci`。已有工作区先用 `git status` 检查自己的修改，干净的 main 可执行 `git pull --ff-only origin main`。
2. 新工作区复制 `.env.example` 为 `.env.local`。已有配置沿用原文件。按模板填写 `SITE_URL`、CloudBase 环境 ID、实际地域、PostgreSQL 模式及后端凭据。管理员口令和会话密钥由维护者单独交付。现有环境需沿用原加密配置，以便读取已保存的个人 API。[配置与密钥说明](USER_API.md)
3. 在新建的测试环境开启邮箱验证码与邮件代发，按项目配置设置访问权限。新库运行 `npm run cloudbase:init` 初始化结构。如需网络示例菜单再运行 `npm run cloudbase:seed`。接手已有库可先运行 `npm run cloudbase:check`，该命令会执行连接及临时读写检查。
4. 运行 `npm run dev`，浏览器打开 `http://127.0.0.1:3001/`，与 `SITE_URL` 保持一致。用测试账号登录，打开左下角「我的 API」保存模型配置，再点击测试。现场需要识图时，另行确认账号模型支持图片输入且校园菜单具备参考照片。
5. 在 `/admin` 用管理员口令进入维护页。先导入一小批 CSV、Excel 或照片，核对价格、类别和来源，确认后再从校园菜单中检索。示例数据请保留在示例模式。

## 改哪一块

| 需求 | 入口 | 改完检查 |
| --- | --- | --- |
| 首页、筛选和套餐份数 | `components/agent-planner.tsx`、`components/meal-filters.tsx` | 暂选后取消、完成后刷新推荐、切换模式保留份数、详情返回 |
| 个性化卡片 | `components/personalized-picks.tsx`、`app/api/personalized/route.ts` | 游客、登录、空结果、缺图和不同预算 |
| 推荐与识图 | `app/api/agent/recommend/`、`app/api/vision/find-dish/` | 预算总额、配料待核实、无匹配、取消与超时 |
| 菜单与订单 | `lib/db.ts`、`app/api/orders/`、`cloudbase/` | 数据模式隔离、分店结算、配送费用与订单归属 |

## 提交前复测

```shell
npm run typecheck
npm test
npm run build
```

复测手机布局时，先运行 `npm run start`，再用另一个终端运行 `node scripts/motion-browser.cjs`。脚本默认连接本机 3001 端口并使用 Edge，支持通过 `TEST_BROWSER` 指定兼容浏览器的可执行文件。浏览器脚本用固定菜单和账号响应验证交互。验收真实邮件、云数据库或模型连接时，需另外用测试账号操作。

## 现场排查

| 现象 | 先检查 |
| --- | --- |
| 首页没有菜品 | 确认数据模式、菜单是否已入库以及筛选条件，点「重置」后需点「完成」。 |
| 提交时要求配置 API | 确认当前登录账号，在「我的 API」测试地址、模型权限和额度。 |
| 请求来源无效 | 对照地址栏和 `SITE_URL` 的协议、主机和端口，修改环境文件后重启服务。 |
| 无法匹配图片 | 确认处于校园菜单模式，上传单道菜照片，检查视觉模型与参考图库。 |

复现评审现场可在单独目录检出 `v2.1.0` 并使用测试环境。日常提交通过功能分支同步，评审版标签固定指向本次交付。
