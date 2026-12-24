import { NextResponse } from "next/server";
import { getStores } from "@/lib/stores";
import { modeSchema } from "@/lib/commerce-types";
import { apiError,AppError } from "@/lib/errors";
export async function GET(request:Request,context:{params:Promise<{id:string}>}){try{
  const {id}=await context.params,mode=modeSchema.parse(new URL(request.url).searchParams.get("mode")||"live");
  const store=(await getStores(mode)).find(s=>s.items.some(i=>i.id===id));
  if(!store)return NextResponse.redirect(new URL(`/browse?mode=${mode}&missing=1`,request.url));
  return NextResponse.redirect(new URL(`/stores/${store.id}?mode=${mode}&dish=${encodeURIComponent(id)}`,request.url));
}catch(e){return apiError(e);}}
