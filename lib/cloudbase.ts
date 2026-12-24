import cloudbase from "@cloudbase/node-sdk";
import { AppError } from "./errors";
let cached: ReturnType<typeof cloudbase.init> | undefined;
export function cloudConfigured() {
  return !!(
    process.env.CLOUDBASE_ENV_ID &&
    (process.env.CLOUDBASE_APIKEY ||
      (process.env.TENCENTCLOUD_SECRETID && process.env.TENCENTCLOUD_SECRETKEY))
  );
}
export function getCloud() {
  if (!cloudConfigured())
    throw new AppError(
      503,
      "CloudBase 尚未配置。请在本地填写环境 ID 和服务端凭据。",
    );
  cached ??= cloudbase.init({
    env: process.env.CLOUDBASE_ENV_ID!,
    ...(process.env.CLOUDBASE_REGION
      ? { region: process.env.CLOUDBASE_REGION }
      : {}),
    ...(process.env.CLOUDBASE_APIKEY
      ? { accessKey: process.env.CLOUDBASE_APIKEY }
      : {
          secretId: process.env.TENCENTCLOUD_SECRETID!,
          secretKey: process.env.TENCENTCLOUD_SECRETKEY!,
        }),
    timeout: 12000,
  });
  return cached;
}
export const COLLECTIONS = { menus: "menu_items", imports: "menu_imports" };
export function cloudError(error?: unknown) {
  const details =
    error && typeof error === "object"
      ? (error as { code?: unknown; message?: unknown })
      : {};
  const reason =
    `${String(details.code || "")} ${String(details.message || "")}`.toLowerCase();
  const message = /invalid_access_token|signing key|jsonwebtoken/.test(reason)
    ? "CloudBase API Key 无效或无法验证签名，请确认环境与地域一致，并检查该环境的服务端 API Key 是否仍有效。"
    : /permission|unauthoriz|forbidden|auth|credential|signature|secret/.test(
          reason,
        )
      ? "CloudBase 鉴权或权限不足，请检查服务端凭据及环境授权。"
      : /index/.test(reason)
        ? "CloudBase 查询缺少索引，请按运行说明在控制台创建索引。"
        : /pgrst205|42p01|collection.*(exist|found)|database_collection_not_exist/.test(
              reason,
            )
          ? "CloudBase 菜单表或集合不存在，请先运行 cloudbase:init。"
          : /timeout|timed|network|connect|fetch/.test(reason)
            ? "CloudBase 连接超时或网络不可达，请检查环境地域与网络。"
            : "CloudBase 连接失败，请检查环境、服务端权限、集合及网络。";
  return new AppError(503, message);
}
