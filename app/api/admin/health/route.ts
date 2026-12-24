import { NextResponse } from "next/server";
import { requireAdmin, sameOrigin, rateLimit, clientKey } from "@/lib/auth";
import { databaseDiagnostics, aiDiagnostics } from "@/lib/diagnostics";
import { aiConfigured } from "@/lib/ai";
import { apiError } from "@/lib/errors";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function GET() {
  try {
    await requireAdmin();
    return NextResponse.json(
      {
        database: await databaseDiagnostics(),
        textConfigured: aiConfigured(),
        visionConfigured: aiConfigured(true),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return apiError(error);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    await requireAdmin();
    rateLimit(`ai-health:${clientKey(request)}`, 1, 5 * 60000);
    return NextResponse.json(await aiDiagnostics(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return apiError(error);
  }
}
