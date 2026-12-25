import { NextResponse } from "next/server";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { listMealPresets,saveMealPreset } from "@/lib/meal-presets";
import { apiError } from "@/lib/errors";
export async function GET(){try{const user=await requireUser();return NextResponse.json({presets:await listMealPresets(user.id)},{headers:{"Cache-Control":"no-store"}});}catch(e){return apiError(e);}}
export async function POST(request:Request){try{sameOrigin(request);const user=await requireUser();rateLimit(`presets:${user.id}`,30);return NextResponse.json({preset:await saveMealPreset(user.id,await request.json())},{headers:{"Cache-Control":"no-store"}});}catch(e){return apiError(e);}}
