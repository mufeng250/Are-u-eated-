import { NextResponse } from "next/server";
import { createOrder,listOrders } from "@/lib/orders";
import { requireUser } from "@/lib/user-auth";
import { modeSchema } from "@/lib/commerce-types";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { apiError } from "@/lib/errors";
export async function GET(request:Request){try{
  const user=await requireUser(),mode=modeSchema.parse(new URL(request.url).searchParams.get("mode")||"live");
  return NextResponse.json({orders:await listOrders(user.id,mode)},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
export async function POST(request:Request){try{
  sameOrigin(request);const user=await requireUser();rateLimit(`create-order:${user.id}`,20);
  return NextResponse.json({order:await createOrder(user.id,await request.json())},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
