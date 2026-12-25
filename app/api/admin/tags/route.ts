import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, sameOrigin } from "@/lib/auth";
import { listReviewTags, reviewTag } from "@/lib/feedback";
import { apiError } from "@/lib/errors";
export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json(
      { tags: await listReviewTags() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return apiError(e);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    await requireAdmin();
    const data = z
      .object({
        id: z.string().uuid(),
        action: z.enum(["approve", "reject", "merge"]),
        target: z.string().uuid().optional(),
      })
      .strict()
      .parse(await request.json());
    await reviewTag(data.id, data.action, data.target);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
