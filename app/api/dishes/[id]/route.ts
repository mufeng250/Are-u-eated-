import { NextResponse } from "next/server";
import { z } from "zod";
import { findDish, feedbackSummaries, tagStatistics } from "@/lib/feedback";
import { apiError } from "@/lib/errors";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    z.string().min(1).max(80).parse(id);
    const mode = z
      .enum(["live", "demo"])
      .parse(new URL(request.url).searchParams.get("mode") || "live");
    const dish = await findDish(id, mode);
    const [summaries, tags] = await Promise.all([
      feedbackSummaries([id]),
      tagStatistics(id),
    ]);
    return NextResponse.json(
      { dish, feedbackSummary: summaries[id], tags, mode },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
