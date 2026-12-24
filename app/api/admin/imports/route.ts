import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listImports } from "@/lib/db";
import { apiError } from "@/lib/errors";
export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json(
      { imports: (await listImports()).map(({ file_id, ...draft }) => draft) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
