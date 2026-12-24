import { NextResponse } from "next/server";
import { z } from "zod";
import { getOrder,changeOrder } from "@/lib/orders";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { apiError,AppError } from "@/lib/errors";
export async function GET(request:Request,context:{params:Promise<{id:string}>}){try{
  const user=await requireUser(),{id}=await context.params;
  return NextResponse.json({order:await getOrder(user.id,z.string().uuid().parse(id))},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
export async function POST(request:Request,context:{params:Promise<{id:string}>}){try{
  sameOrigin(request);const user=await requireUser(),{id}=await context.params;rateLimit(`order-action:${user.id}`,30);
  const body=z.discriminatedUnion("action",[
    z.object({action:z.literal("pay"),confirmDemo:z.literal(true)}).strict(),
    z.object({action:z.literal("cancel")}).strict(),
  ]).parse(await request.json());
  return NextResponse.json({order:await changeOrder(user.id,z.string().uuid().parse(id),body.action)},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
