import { NextResponse } from "next/server";
import { getMenu, dbConfigured } from "@/lib/db";
import { sampleMenu } from "@/lib/sample-menu";

import { apiError } from "@/lib/errors";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const demo = new URL(request.url).searchParams.get("mode") === "demo";
    const items = dbConfigured()
      ? await getMenu(demo ? "demo" : "live")
      : demo
        ? sampleMenu
        : [];
    return NextResponse.json(
      {
        items,
        mode: demo ? "demo" : "live",
        dbConfigured: dbConfigured(),
        aiConfigured: false,
        canteens: [...new Set(items.map((x) => x.canteen))],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
