import { NextResponse } from "next/server";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { checkPersonalAi } from "@/lib/ai-settings";
import { apiError } from "@/lib/errors";
export const maxDuration=60;
export async function POST(r:Request){try{
 sameOrigin(r);const u=await requireUser();rateLimit(`ai-test:${u.id}`,3);
 return NextResponse.json(await checkPersonalAi(u.id,r.signal),{headers:{"Cache-Control":"no-store"}});
}catch(e){const response=apiError(e);response.headers.set("Cache-Control","no-store");return response;}}
