import { NextResponse } from "next/server";
import { getStores } from "@/lib/stores";
import { modeSchema } from "@/lib/commerce-types";
import { feedbackSummaries } from "@/lib/feedback";
import { apiError,AppError } from "@/lib/errors";
import { emptyFeedback } from "@/lib/feedback-types";
export async function GET(request:Request,context:{params:Promise<{id:string}>}){try{
  const {id}=await context.params,mode=modeSchema.parse(new URL(request.url).searchParams.get("mode")||"live");
  const store=(await getStores(mode)).find(s=>s.id===id);
  if(!store)throw new AppError(404,"找不到这个窗口，请返回总览重新选择。");
  const summaries=await feedbackSummaries(store.items.map(i=>i.id)).catch(()=>({}));
  return NextResponse.json({store:{...store,items:store.items.map(i=>({...i,feedbackSummary:(summaries as Record<string,ReturnType<typeof emptyFeedback>>)[i.id]||emptyFeedback(false)}))}},{headers:{"Cache-Control":"no-store"}});
}catch(e){return apiError(e);}}
