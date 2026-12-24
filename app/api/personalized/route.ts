import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit,clientKey } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { getMenu,dbConfigured } from "@/lib/db";
import { sampleMenu } from "@/lib/sample-menu";
import { constraintsSchema,defaultConstraints } from "@/lib/types";
import { filterMenu } from "@/lib/engine";
import { loadPersonal } from "@/lib/personalization";
import { discover,personalReason } from "@/lib/personalization-engine";
export async function POST(r:Request){try{
  sameOrigin(r);rateLimit(`personal-home:${clientKey(r)}`,60);
  const input=z.object({mode:z.enum(["live","demo"]),constraints:constraintsSchema.default(defaultConstraints)}).strict().parse(await r.json());
  const menu=dbConfigured()?await getMenu(input.mode):input.mode==="demo"?sampleMenu:[];
  const user=await currentUser().catch(()=>null),context=await loadPersonal(user?.id||null,menu,input.mode);
  const eligible=filterMenu(menu,input.constraints).filter(d=>d.price!==null&&!(d.meal_kind==="combo"&&!d.combo_verified));
  const items=discover(eligible,context.profile,input.mode).map(d=>({...d,personalReason:personalReason(d,context.profile,input.mode)||"换个选择，看看这道菜"}));
  return NextResponse.json({items,personalization:context.status},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
