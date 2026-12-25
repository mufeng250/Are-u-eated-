import { NextResponse } from "next/server";
import { z } from "zod";
import {
  findDish,
  ownFeedback,
  saveFeedback,
  feedbackSummaries,
  tagStatistics,
} from "@/lib/feedback";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin, rateLimit } from "@/lib/auth";
import { apiError } from "@/lib/errors";
async function context(request: Request, params: Promise<{ id: string }>) {
  const user = await requireUser();
  const { id } = await params;
  const mode = z
    .enum(["live", "demo"])
    .parse(new URL(request.url).searchParams.get("mode") || "live");
  await findDish(id, mode);
  return { user, id };
}
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id, user } = await context(request, params);
    return NextResponse.json(
      { mine: await ownFeedback(id, user.id) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    sameOrigin(request);
    const { id, user } = await context(request, params);
    rateLimit(`feedback:${user.id}`, 30);
    await saveFeedback(id, user.id, await request.json());
    const [mine, summary, tags] = await Promise.all([
      ownFeedback(id, user.id),
      feedbackSummaries([id]),
      tagStatistics(id),
    ]);
    return NextResponse.json(
      { mine, feedbackSummary: summary[id], tags },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
