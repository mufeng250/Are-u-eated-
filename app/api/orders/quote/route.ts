import { NextResponse } from "next/server";
import { getQuote } from "@/lib/orders";
import { sameOrigin,rateLimit,clientKey } from "@/lib/auth";
import { apiError } from "@/lib/errors";
export async function POST(request:Request){try{
  sameOrigin(request);rateLimit(`quote:${clientKey(request)}`,40);
  return NextResponse.json({quote:await getQuote(await request.json())},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
