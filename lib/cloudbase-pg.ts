import { randomUUID } from "node:crypto";
import cloudbase from "@cloudbase/js-sdk";
import { AppError } from "./errors";
export const pgMode = () => process.env.CLOUDBASE_DATABASE_MODE === "postgres";
export const PG_BUCKET = "menu-sources";
export const pgBase = () =>
  `https://${process.env.CLOUDBASE_ENV_ID}.api.tcloudbasegateway.com`;
export class PgError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function pgRequest(path: string, init: RequestInit = {}) {
  if (!process.env.CLOUDBASE_APIKEY)
    throw new AppError(503, "PostgreSQL 模式需要服务端 CloudBase API Key。");
  let response: Response;
  try {
    response = await fetch(pgBase() + path, {
      ...init,
      headers: {
        Authorization: `Bearer ${process.env.CLOUDBASE_APIKEY}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new AppError(504, "CloudBase PostgreSQL 连接超时，请检查网络。");
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new PgError(
      String(error.code || response.status),
      String(error.message || "CloudBase 请求失败"),
      response.status,
    );
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
export const pgSql = (sql: string, parameters: unknown[] = []) =>
  pgRequest("/v1/rdb/exec-pgsql", {
    method: "POST",
    body: JSON.stringify({ sql, parameters, role: "cloudbase_postgres" }),
  });
type Table = "menu_items" | "menu_imports";
export async function pgRead<T>(
  table: Table,
  query: Record<string, string> = {},
): Promise<T[]> {
  const rows = (await pgRequest(
    `/v1/rdb/rest/${table}?${new URLSearchParams({ select: "id,data", ...query })}`,
  )) as { id: string; data: T }[];
  return rows.map((row) => ({ ...row.data, id: row.id }));
}
export async function pgWrite(table: Table, id: string, data: unknown) {
  await pgRequest(`/v1/rdb/rest/${table}`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ id, data }),
  });
}
export async function pgDelete(table: Table, id: string) {
  await pgRequest(
    `/v1/rdb/rest/${table}?${new URLSearchParams({ id: `eq.${id}` })}`,
    { method: "DELETE" },
  );
}
let storage: ReturnType<typeof cloudbase.init>["storage"] | undefined;
export function pgStorage() {
  storage ??= cloudbase.init({
    env: process.env.CLOUDBASE_ENV_ID!,
    region: process.env.CLOUDBASE_REGION || "ap-shanghai",
    accessKey: process.env.CLOUDBASE_APIKEY!,
  }).storage;
  return storage;
}
export async function pgUpload(bytes: Buffer, name: string, mime: string) {
  const key = `${randomUUID()}/${name}`;
  const result = await pgStorage()
    .from(PG_BUCKET)
    .upload(key, bytes, { contentType: mime });
  if (result.error) throw result.error;
  return `pg://${PG_BUCKET}/${key}`;
}
function fileKey(fileId: string) {
  if (!fileId.startsWith(`pg://${PG_BUCKET}/`))
    throw new AppError(400, "来源文件标识无效。");
  return fileId.slice(`pg://${PG_BUCKET}/`.length);
}
export async function pgDownload(fileId: string) {
  const result = await pgStorage().from(PG_BUCKET).download(fileKey(fileId));
  if (result.error) throw result.error;
  if (!result.data) throw new AppError(404, "来源文件不存在。");
  return Buffer.from(await result.data.arrayBuffer());
}
export async function pgRemove(fileId: string) {
  const result = await pgStorage()
    .from(PG_BUCKET)
    .remove([fileKey(fileId)]);
  if (result.error) throw result.error;
}
