"use client";
import { BowlLoader } from "./meal-motion";
import { Check,OctagonX } from "lucide-react";
import { progressStages,type RecommendProgress } from "@/lib/meal-types";
const labels=["理解需求","筛选菜单","搭配／挑选","核对价格","完成"];
export default function RecommendProgress({progress,busy,failed,cancelled,onCancel}:{progress:RecommendProgress|null;busy:boolean;failed:boolean;cancelled:boolean;onCancel:()=>void}){
  if(!progress&&!busy)return null;
  const index=progress?progressStages.indexOf(progress.stage):-1;
  const done=(i:number)=>!!progress?.completedStages?.includes(progressStages[i])||(!busy&&!failed&&!cancelled&&progress?.stage==="complete"&&i===4);
  return <section className={`recommend-progress ${failed?"is-failed":""}`} aria-label="推荐处理进度"><div className="progress-caption"><div role="status" aria-live="polite">{busy?<BowlLoader />:failed?<OctagonX size={17}/>:<Check size={17}/>}<strong>{cancelled?"本次推荐已取消":failed?`处理未完成：${labels[Math.max(0,index)]}`:progress?.label||"正在连接推荐服务…"}</strong></div>{busy&&<button type="button" className="text-button" onClick={onCancel}>取消本次</button>}</div><ol>{labels.map((label,i)=><li key={label} className={`${done(i)?"is-done":""} ${i===index?"is-current":""}`}><span>{done(i)?<Check size={11}/>:i+1}</span>{label}</li>)}</ol><small>{progress?.engine==="ai"?"本次已调用 AI；这里只展示实际处理阶段。":"规则／菜单处理；尚未调用 AI。"}</small></section>;
}
