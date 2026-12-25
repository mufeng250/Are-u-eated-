import { withSpiceEvidence } from "./spice";
import { createHash, randomUUID } from "node:crypto";
import { AppError } from "./errors";
import {
  getCloud,
  cloudConfigured,
  cloudError,
  COLLECTIONS,
} from "./cloudbase";
import { menuInputSchema, type MenuInput, type MenuItem } from "./types";
import {
  pgMode,
  pgRead,
  pgWrite,
  pgUpload,
  pgDownload,
  pgRequest,
} from "./cloudbase-pg";
export type Dataset = "demo" | "live";
export type Draft = {
  id: string;
  items: unknown[];
  status: "draft" | "confirmed";
  warning: string | null;
  created_at: string;
  dataset: Dataset;
  file_id: string;
  file_name: string;
  mime: string;
  kind: "photo" | "table" | "seed";
};
export const dbConfigured = cloudConfigured;
export function menuKey(
  item: Pick<MenuInput, "name" | "canteen" | "location">,
  dataset: Dataset,
) {
  return createHash("sha256")
    .update(
      [dataset, item.canteen, item.location || "", item.name]
        .map((x) =>
          x.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, ""),
        )
        .join("|"),
    )
    .digest("hex");
}
const clean = (value: unknown) => JSON.parse(JSON.stringify(value));
type Database = ReturnType<ReturnType<typeof getCloud>["database"]>;
export async function getMenu(dataset: Dataset = "live"): Promise<MenuItem[]> {
  if (!dbConfigured()) return [];
  try {
    if (pgMode()) {
      const rows = await pgRead<MenuItem>("menu_items", {
        "data->>dataset": `eq.${dataset}`,
        order: "data->>verified_at.desc",
        limit: "1000",
      });
      return rows.map((row) => ({
        ...row,
        ...menuInputSchema.parse(row),
        dataset,
      })).map(withSpiceEvidence);
    }
    const db = getCloud().database();
    const all: MenuItem[] = [];
    for (let offset = 0; offset < 1000; offset += 100) {
      const result = await db
        .collection(COLLECTIONS.menus)
        .where({ dataset })
        .orderBy("verified_at", "desc")
        .skip(offset)
        .limit(100)
        .get();
      for (const value of result.data) {
        const row = value as unknown as MenuItem & { _id: string };
        all.push({
          ...menuInputSchema.parse(row),
          id: row._id,
          dataset,
          source_id: row.source_id,
          source_label: row.source_label,
          verified_at: row.verified_at,
          ...(row.image_url
            ? { image_url: row.image_url, image_source: row.image_source }
            : {}),
        });
      }
      if (result.data.length < 100) break;
    }
    return all.map(withSpiceEvidence);
  } catch (error) {
    throw cloudError(error);
  }
}
export async function uploadSource(
  bytes: Buffer,
  fileName: string,
  mime: string,
) {
  try {
    if (pgMode()) return await pgUpload(bytes, fileName, mime);
    const response = await getCloud().uploadFile({
      cloudPath: `menu-sources/${randomUUID()}/${fileName}`,
      fileContent: bytes,
    });
    if (!response.fileID) throw new Error();
    return response.fileID;
  } catch (error) {
    throw cloudError(error);
  }
}
export async function saveDraft(draft: Omit<Draft, "created_at" | "status">) {
  try {
    if (pgMode()) {
      await pgWrite("menu_imports", draft.id, {
        ...draft,
        status: "draft",
        created_at: new Date().toISOString(),
      });
      return;
    }
    await getCloud()
      .database()
      .collection(COLLECTIONS.imports)
      .doc(draft.id)
      .set(
        clean({
          ...draft,
          status: "draft",
          created_at: new Date().toISOString(),
        }),
      );
  } catch (error) {
    throw cloudError(error);
  }
}
export async function getImport(id: string): Promise<Draft | null> {
  try {
    if (pgMode())
      return (
        (
          await pgRead<Draft>("menu_imports", { id: `eq.${id}`, limit: "1" })
        )[0] || null
      );
    const response = await getCloud()
      .database()
      .collection(COLLECTIONS.imports)
      .doc(id)
      .get();
    const row = response.data[0];
    return row ? (row as unknown as Draft) : null;
  } catch (error) {
    throw cloudError(error);
  }
}
export async function listImports(): Promise<Draft[]> {
  try {
    if (pgMode())
      return await pgRead<Draft>("menu_imports", {
        order: "data->>created_at.desc",
        limit: "30",
      });
    const response = await getCloud()
      .database()
      .collection(COLLECTIONS.imports)
      .orderBy("created_at", "desc")
      .limit(30)
      .get();
    return response.data as unknown as Draft[];
  } catch (error) {
    throw cloudError(error);
  }
}
export async function downloadSource(id: string) {
  const draft = await getImport(id);
  if (!draft) throw new AppError(404, "来源文件不存在。");
  if (!draft.file_id)
    throw new AppError(404, "此批次没有来源文件，请查看菜品的公开来源链接。");
  try {
    if (pgMode())
      return {
        bytes: await pgDownload(draft.file_id),
        name: draft.file_name,
        mime: draft.mime,
      };
    const file = await getCloud().downloadFile({ fileID: draft.file_id });
    if (!file.fileContent) throw new Error();
    return {
      bytes: Buffer.from(file.fileContent),
      name: draft.file_name,
      mime: draft.mime,
    };
  } catch (error) {
    throw cloudError(error);
  }
}
export async function confirmDraft(
  id: string,
  items: MenuInput[],
  duplicates: "skip" | "update",
) {
  const keys = items.map((x) => menuKey(x, "live"));
  if (new Set(keys).size !== keys.length)
    throw new AppError(400, "同一批次中有重复菜品，请先删除重复行。");
  try {
    if (pgMode()) {
      const draft = await getImport(id);
      if (!draft || draft.status !== "draft")
        throw new AppError(409, "这份菜单已确认，或草稿不存在。请刷新列表。");
      try {
        return (await pgRequest("/v1/rdb/rest/rpc/confirm_menu_import", {
          method: "POST",
          body: JSON.stringify({
            p_id: id,
            p_items: items.map((data) => ({
              id: menuKey(data, draft.dataset),
              data,
            })),
            p_duplicates: duplicates,
          }),
        })) as { ok: boolean; count: number; skipped: number };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("IMPORT_ALREADY_CONFIRMED")
        )
          throw new AppError(409, "这份菜单已确认，请刷新列表。");
        throw error;
      }
    }
    return await getCloud()
      .database()
      .runTransaction(async (transaction: Pick<Database, "collection">) => {
        const imports = transaction.collection(COLLECTIONS.imports);
        const found = await imports.doc(id).get();
        const draft = found.data[0] as unknown as Draft | undefined;
        if (!draft || draft.status !== "draft")
          throw new AppError(409, "这份菜单已确认，或草稿不存在。请刷新列表。");
        let count = 0,
          skipped = 0;
        const now = new Date().toISOString();
        for (const input of items) {
          const key = menuKey(input, draft.dataset);
          const ref = transaction.collection(COLLECTIONS.menus).doc(key);
          const existing = await ref.get();
          if (existing.data.length && duplicates === "skip") {
            skipped++;
            continue;
          }
          await ref.set(
            clean({
              ...input,
              id: key,
              dataset: draft.dataset,
              source_id: id,
              source_label: `${draft.kind === "photo" ? "菜单照片" : draft.kind === "table" ? "表格导入" : "公开资料"} · ${draft.dataset === "demo" ? "网络历史示例" : "人工校对"} · ${now.slice(0, 10)}`,
              verified_at: now,
            }),
          );
          count++;
        }
        await imports.doc(id).update(
          clean({
            status: "confirmed",
            items,
            confirmed_at: now,
            count,
            skipped,
          }),
        );
        return { ok: true, count, skipped };
      });
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw cloudError(error);
  }
}
