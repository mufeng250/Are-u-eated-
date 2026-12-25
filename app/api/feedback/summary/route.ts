import { NextResponse } from "next/server";
import { z } from "zod";
import { findDish, feedbackSummaries } from "@/lib/feedback";
import { getMenu, dbConfigured } from "@/lib/db";
import { sampleMenu } from "@/lib/sample-menu";
import { apiError } from "@/lib/errors";
export async function POST(request: Request) {
  try {
    const input = z
      .object({
        mode: z.enum(["live", "demo"]),
        ids: z.array(z.string().min(1).max(80)).max(100),
      })
      .strict()
      .parse(await request.json());
    const menu = dbConfigured()
      ? await getMenu(input.mode)
      : input.mode === "demo"
        ? sampleMenu
        : [];
    const valid = new Set(menu.map((x) => x.id));
    const ids = [...new Set(input.ids)].filter((id) => valid.has(id));
    return NextResponse.json(
      { summaries: await feedbackSummaries(ids) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
