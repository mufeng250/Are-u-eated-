import { NextResponse } from "next/server";
import { getStores } from "@/lib/stores";
import { modeSchema } from "@/lib/commerce-types";
import { apiError } from "@/lib/errors";
export async function GET(request:Request){try{
  const params=new URL(request.url).searchParams,mode=modeSchema.parse(params.get("mode")||"live");
  return NextResponse.json({mode,stores:await getStores(mode)},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
