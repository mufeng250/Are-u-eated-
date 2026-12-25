import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { deleteMealPreset,saveMealPreset } from "@/lib/meal-presets";
import { apiError } from "@/lib/errors";
export async function PATCH(request:Request,context:{params:Promise<{id:string}>}){try{sameOrigin(request);const user=await requireUser();rateLimit(`presets:${user.id}`,30);const {id}=await context.params;return NextResponse.json({preset:await saveMealPreset(user.id,await request.json(),z.string().uuid().parse(id))},{headers:{"Cache-Control":"no-store"}});}catch(e){return apiError(e);}}
export async function DELETE(request:Request,context:{params:Promise<{id:string}>}){try{sameOrigin(request);const user=await requireUser();rateLimit(`presets:${user.id}`,30);const {id}=await context.params;await deleteMealPreset(user.id,z.string().uuid().parse(id));return NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});}catch(e){return apiError(e);}}
