import { NextResponse } from "next/server";
import { getMenu, dbConfigured } from "@/lib/db";
import { sampleMenu } from "@/lib/sample-menu";

import { apiError } from "@/lib/errors";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const demo = params.get("mode") === "demo";
    const metaOnly = params.get("meta") === "1";
    const items = dbConfigured()
      ? await getMenu(demo ? "demo" : "live")
      : demo
        ? sampleMenu
        : [];
    const canteens = [...new Set(items.map((x) => x.canteen))];
    return NextResponse.json(
      metaOnly ? { mode: demo ? "demo" : "live", dbConfigured: dbConfigured(), aiConfigured: false, canteens } : {
        items,
        mode: demo ? "demo" : "live",
        dbConfigured: dbConfigured(),
        aiConfigured: false,
        canteens,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
