# Next.js 安全升级：16.4.2 → 16.5.3（2026-12-25）

## 原因

`start-local.cmd` 的 `next dev` 提示：已安装 Next.js 16.4.2 受已知安全漏洞影响，建议升级到 16.5.3。用户确认 VPN 已开并授权更新。

## 升级前备份

- Git 提交：`9ef9425`（首页加载优化后的稳定基线）。
- 备份标签：`backup-before-next-upgrade-20261225-082330`。
- 全历史 bundle：`C:\Users\sen0724\Desktop\CZB_101\guoSaiV001\_backups\campus-bites-personalized-before-next-upgrade-20261225-082330.bundle`（37MB）。
- SHA-256：`fa00641763004a910254216694e60946475df3cc98e701b9687350fa50c10002`。
- 另存原依赖清单：同目录 `package.json.before-next-20261225-082330`、`package-lock.json.before-next-20261225-082330`。
- 原 dev 进程停在交互升级提示上，已停止其进程树（PID19080＋子进程22540）；`next-env.d.ts` 的开发态生成差异已还原。

## 变更

- `package.json`：`next` 从 `"^16.0.0"` 精确锁定为 `"16.5.3"`。
- `package-lock.json`：重新解析安装，已确认 root声明/锁文件/实际安装均为 `16.5.3`；附带 Next 传递依赖 `@next/*`、`@next/safe-image-optimization` 等及新解析的 sharp 可选平台包版本更新。没有新增手工业务依赖。
- `npm install next@16.5.3 --save-exact --no-audit --no-fund`：exit0。npm 警告原有 `node_modules` 是链接/非普通目录，此次转为项目内真实目录并安装357 packages；本机 Node v24.21.0、npm11.19.0。
- `AGENTS.md`：Next16.5.3 dev 自动新增 `nextjs-agent-upgrade` 说明块（工具自动生成，按规则随升级提交，避免每次启动反复弄脏工作树）。
- 业务源码未改；未顺手做 zod/vitest/exceljs/cloudbase 等大版本升级。

## 验证

- 实际安装：next16.5.3、react/react-dom19.3.1、sharp0.34.5(libvips8.17.3)、tsx4.23.15、typescript5.9.3、vitest3.2.7，native require 正常。
- `tsc --noEmit` exit0；Vitest **42文件 / 363项全部通过**。
- Next16.5.3生产构建 exit0，35静态/动态路由全部产出；构建日志无 security version upgrade / deprecation warning。
- 生产服务器启动日志 `▲ Next.js 16.5.3`、`Ready in 911ms`；实测 `/`、`/classic`、`/map`、`/browse`、`/api/menu?meta=1`、`/api/stores`、dish detail HTTP200；vision POST未登录HTTP401（路由正常门禁）。
- Playwright真实生产首页：guest6张猜你喜欢卡、6张 `_next/image`缩略图全部加载成功、无 pageerror/横向溢出；首页API仍只有 meta/auth/personalized，无stores；`/browse`显示16个窗口；canteens仍南区/北区；真实菜品详情200。
- `npm run dev`（start-local实际调用）：`▲ Next.js 16.5.3 (webpack)`，`Ready in 2.1s`，`GET / 200`；日志中安全漏洞提示/交互升级 prompt计数为0。验收后已停止开发服务器，不留下会话绑定的后台任务。用户重新双击 `start-local.cmd` 即可。
- `npm audit --json`：**`next` 已不在漏洞列表中（null）**。审计仍列出16项其他既有依赖告警（例如 dev-only vitest/vite/tinypool，以及 cloudbase/exceljs/zod/sharp 等）；其中多项修复要求跨大版本，未在本次安全提示授权内擅自升级，建议另开兼容性评估。

## 回滚

- 代码/锁文件：`git revert <upgrade commit>` 后重新 `npm ci`。
- 完整恢复：标签 `backup-before-next-upgrade-20261225-082330` / 上述 bundle；依赖清单副本可直接比较或恢复后 `npm ci`。
- 旧 Next16.4.2有已知安全漏洞，不建议仅因兼容性问题长期留在该版本；如回滚应知悉该风险。
