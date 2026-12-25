import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, sameOrigin, clientKey, rateLimit } from "@/lib/auth";
import { confirmDraft } from "@/lib/db";
import { menuInputSchema } from "@/lib/types";
import { AppError, apiError } from "@/lib/errors";
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    await requireAdmin();
    rateLimit(`confirm:${clientKey(request)}`, 10);
    const body = z
      .object({
        id: z.string().uuid(),
        confirmed: z.literal(true),
        items: z.array(menuInputSchema).min(1).max(50),
        duplicates: z.enum(["skip", "update"]).default("skip"),
      })
      .parse(await request.json());
    const result = await confirmDraft(body.id, body.items, body.duplicates);
    if (!result?.ok)
      throw new AppError(409, "这份菜单已确认，或草稿不存在。请刷新草稿列表。");
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error);
  }
}
