import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin, sameOrigin, rateLimit, clientKey } from "@/lib/auth";
import { parseMenuTable, rowIssues } from "@/lib/imports";
import { getMenu, menuKey, saveDraft, uploadSource } from "@/lib/db";
import { AppError, apiError } from "@/lib/errors";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    await requireAdmin();
    rateLimit(`table:${clientKey(request)}`, 6);
    if (
      Number(request.headers.get("content-length") || 0) >
      4 * 1024 * 1024 + 10000
    )
      throw new AppError(413, "表格请小于4MB。");
    const form = await request.formData(),
      file = form.get("file");
    const dataset = z
      .enum(["demo", "live"])
      .parse(form.get("dataset") || "live");
    if (
      !(file instanceof File) ||
      file.size > 4 * 1024 * 1024 ||
      file.size === 0
    )
      throw new AppError(400, "请选择小于4MB的 XLSX 或 CSV 表格。");
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    const bytes = Buffer.from(await file.arrayBuffer());
    const items = await parseMenuTable(bytes, extension);
    const existing = await getMenu(dataset);
    const existingKeys = new Set(
      existing.map((item) => menuKey(item, dataset)),
    );
    const duplicates = items.flatMap((item, index) =>
      existingKeys.has(menuKey(item, dataset)) ? [index] : [],
    );
    const issues = rowIssues(items);
    const id = randomUUID();
    const mime =
      extension === "csv"
        ? "text/csv; charset=utf-8"
        : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const fileId = await uploadSource(bytes, `menu.${extension}`, mime);
    const warning = duplicates.length
      ? `有 ${duplicates.length} 行与已发布菜品重复，默认跳过；也可在确认时选择更新。`
      : null;
    await saveDraft({
      id,
      file_id: fileId,
      file_name: `menu.${extension}`,
      mime,
      dataset,
      kind: "table",
      items,
      warning,
    });
    return NextResponse.json(
      { id, items, issues, duplicates, warning, kind: "table", dataset },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
