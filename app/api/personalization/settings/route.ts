import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { personalSettings,setPersonalSettings,resetPersonal } from "@/lib/personalization";
const response=(data:unknown)=>NextResponse.json(data,{headers:{"Cache-Control":"no-store"}});
export async function GET(){try{const u=await requireUser();return response(await personalSettings(u.id));}catch(e){return apiError(e);}}
export async function PATCH(r:Request){try{sameOrigin(r);const u=await requireUser();rateLimit(`personal-settings:${u.id}`,20);const {enabled}=z.object({enabled:z.boolean()}).strict().parse(await r.json());await setPersonalSettings(u.id,enabled);return response({enabled});}catch(e){return apiError(e);}}
export async function DELETE(r:Request){try{sameOrigin(r);const u=await requireUser();rateLimit(`personal-reset:${u.id}`,5);await resetPersonal(u.id);return response({reset:true});}catch(e){return apiError(e);}}
