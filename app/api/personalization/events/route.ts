import { NextResponse } from "next/server";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { apiError,AppError } from "@/lib/errors";
import { recordEvent } from "@/lib/personalization";
export async function POST(request: Request) {
  try { sameOrigin(request); const user = await requireUser(); rateLimit(`behavior:${user.id}`,120);
    if(Number(request.headers.get("content-length")||0)>2000)throw new AppError(413,"记录内容过长");
    const rows=await recordEvent(user.id,await request.json());return NextResponse.json({ recorded: rows[0]?.recorded === true },{headers:{"Cache-Control":"no-store"}});
  } catch(e){return apiError(e);}
}
