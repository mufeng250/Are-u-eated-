import { z } from "zod";
import { constraintsSchema,type RecommendResponse } from "./types";
import { progressStages,type RecommendProgress,type ProgressStage } from "./meal-types";
export class RecommendationStreamError extends Error {
  constructor(message:string,public stage?:ProgressStage){super(message);this.name="RecommendationStreamError";}
}
const progressSchema=z.object({stage:z.enum(progressStages),label:z.string().max(200),engine:z.enum(["ai","rules"]),completedStages:z.array(z.enum(progressStages)).max(5).optional()});
const resultSchema=z.object({status:z.enum(["ok","clarify","empty"]),mode:z.enum(["demo","live"]),engine:z.enum(["ai","rules"]),message:z.string(),items:z.array(z.unknown()).max(3),constraints:constraintsSchema,seenIds:z.array(z.string()),suggestions:z.array(z.string()),bundles:z.array(z.unknown()).max(3).optional(),mainOnlyBundles:z.array(z.unknown()).max(3).optional()});
export async function readRecommendation(response:Response,onProgress:(progress:RecommendProgress)=>void,signal:AbortSignal):Promise<RecommendResponse>{
  if(!response.ok){const body=await response.json().catch(()=>({}));throw new RecommendationStreamError(body.error||"请求失败，请重试。");}
  if(!response.headers.get("content-type")?.includes("text/event-stream")){
    const raw=await response.json();if(!resultSchema.safeParse(raw).success)throw new RecommendationStreamError("推荐返回格式异常。");return raw;
  }
  if(!response.body)throw new RecommendationStreamError("进度连接不可用，请重试。");
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="",total=0,result:RecommendResponse|undefined,last:ProgressStage|undefined;
  const frame=(text:string)=>{
    const lines=text.split("\n"),event=lines.find(l=>l.startsWith("event:"))?.slice(6).trim(),data=lines.filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trimStart()).join("\n");
    if(!data)return;
    let raw:unknown;try{raw=JSON.parse(data);}catch{throw new RecommendationStreamError("进度数据损坏，请重试。",last);}
    if(event==="progress"){const parsed=progressSchema.safeParse(raw);if(!parsed.success)throw new RecommendationStreamError("进度数据格式异常。",last);last=parsed.data.stage;onProgress(parsed.data);}
    else if(event==="result"){if(!resultSchema.safeParse(raw).success)throw new RecommendationStreamError("推荐结果格式异常。",last);result=raw as RecommendResponse;}
    else if(event==="error"){const e=raw as {message?:string;stage?:ProgressStage};throw new RecommendationStreamError(e.message||"推荐失败，请重试。",progressStages.includes(e.stage!)?e.stage:last);}
  };
  const abortReader=()=>{void reader.cancel().catch(()=>{});};
  signal.addEventListener("abort",abortReader,{once:true});
  try{
    while(true){signal.throwIfAborted();const chunk=await reader.read();if(chunk.done)break;total+=chunk.value.byteLength;if(total>2*1024*1024)throw new RecommendationStreamError("推荐响应过大，请重试。",last);buffer+=decoder.decode(chunk.value,{stream:true});buffer=buffer.replace(/\r\n/g,"\n");let at;while((at=buffer.indexOf("\n\n"))>=0){frame(buffer.slice(0,at));buffer=buffer.slice(at+2);}}
    buffer+=decoder.decode();if(buffer.trim())frame(buffer);signal.throwIfAborted();
    if(!result)throw new RecommendationStreamError("连接已中断，未收到完整推荐结果，请重试。",last);
    return result;
  }finally{signal.removeEventListener("abort",abortReader);await reader.cancel().catch(()=>{});reader.releaseLock();}
}
