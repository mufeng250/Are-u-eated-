import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { templateFile } from "@/lib/imports";
import { apiError } from "@/lib/errors";
export async function GET(request: Request) {
  try {
    await requireAdmin();
    const format =
      new URL(request.url).searchParams.get("format") === "csv"
        ? "csv"
        : "xlsx";
    const bytes = await templateFile(format);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type":
          format === "csv"
            ? "text/csv; charset=utf-8"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="menu-template.${format}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
