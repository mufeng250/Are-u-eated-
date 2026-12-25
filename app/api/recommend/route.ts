import { requireUser } from "@/lib/user-auth";
import { requirePersonalAi } from "@/lib/ai-settings";
import { NextResponse } from "next/server";
import { recommendRequestSchema } from "@/lib/types";
import { runRecommendation } from "@/lib/recommendation";
import { sameOrigin,rateLimit,clientKey } from "@/lib/auth";
import { apiError,AppError } from "@/lib/errors";
import type { ProgressStage } from "@/lib/meal-types";
export const maxDuration=60;
export async function POST(request:Request){
  try{
    sameOrigin(request);rateLimit(`recommend:${clientKey(request)}`,20);
    if(Number(request.headers.get("content-length")||0)>20000)throw new AppError(413,"输入内容过长。");
    const user=await requireUser();
    const personalAi=await requirePersonalAi(user.id);
    const input=recommendRequestSchema.parse(await request.json());
    if(!request.headers.get("accept")?.includes("text/event-stream"))return NextResponse.json(await runRecommendation(input,undefined,request.signal,user.id,personalAi),{headers:{"Cache-Control":"no-store"}});
    const abort=new AbortController();
    const abortRequest=()=>abort.abort(request.signal.reason);
    request.signal.addEventListener("abort",abortRequest,{once:true});
    if(request.signal.aborted)abortRequest();
    const encoder=new TextEncoder();let stage:ProgressStage="understanding",closed=false;
    const stream=new ReadableStream({
      async start(controller){
        const send=(event:string,data:unknown)=>{if(!closed&&!abort.signal.aborted)controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));};
        const heartbeat=setInterval(()=>{if(!closed&&!abort.signal.aborted)controller.enqueue(encoder.encode(": keep-alive\n\n"));},10000);
        try{
          const result=await runRecommendation(input,progress=>{stage=progress.stage;send("progress",progress);},abort.signal,user.id,personalAi);
          send("result",result);
        }catch(error){
          if(!abort.signal.aborted){const response=apiError(error),body=await response.json();send("error",{stage,status:response.status,message:body.error});}
        }finally{
          clearInterval(heartbeat);request.signal.removeEventListener("abort",abortRequest);
          if(!closed){closed=true;controller.close();}
        }
      },
      cancel(){closed=true;abort.abort(new DOMException("Cancelled","AbortError"));request.signal.removeEventListener("abort",abortRequest);},
    });
    return new Response(stream,{headers:{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store, no-transform","X-Accel-Buffering":"no"}});
  }catch(e){const response=apiError(e);response.headers.set("Cache-Control","no-store");return response;}
}
