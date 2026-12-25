"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Heart, ArrowUpRight, Store } from "lucide-react";
import { useViewer } from "./user-provider";
import { userApi } from "./email-login";
import type { Constraints,MenuItem } from "@/lib/types";
import type { PersonalStatus } from "@/lib/personalization-engine";

export default function PersonalizedPicks({mode,constraints,onLeave}:{mode:"live"|"demo";constraints:Constraints;onLeave:()=>void}) {
  const {user,ready,openLogin}=useViewer();
  const [result,setResult]=useState<{owner:string;scope:string;items:(MenuItem&{personalReason:string})[];personalization:PersonalStatus}|null>(null);
  const [error,setError]=useState(""),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
  const owner=user?.id||"guest",key=JSON.stringify(constraints);
  const scope=mode+":"+key;
  useEffect(()=>{let timer:ReturnType<typeof setTimeout>;const update=()=>{clearTimeout(timer);timer=setTimeout(()=>setRevision(n=>n+1),400);};window.addEventListener("personalization-updated",update);return()=>{clearTimeout(timer);window.removeEventListener("personalization-updated",update);};},[]);
  useEffect(()=>{
    if(!ready)return;
    const controller=new AbortController();setResult(null);setError("");setLoading(true);
    userApi("/api/personalized",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({mode,constraints:JSON.parse(key)}),signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted)setResult({...data,owner,scope});})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[owner,ready,mode,key,revision]);
  const shown=result?.owner===owner&&result.scope===scope?result:null;
  return <section className="personal-picks" aria-label="猜你喜欢"><header><div><span className="detail-kicker">FOR YOU</span><h2><Heart size={19}/>猜你喜欢</h2></div><span>{mode==="demo"?"网络历史示例":"校园菜单"}</span></header>
    <p className="personal-caption">{shown?.personalization.reason||(loading?"正在挑选…":"根据当前筛选，为你找点好吃的")} · 价格与食材以菜单资料为准</p>
    {!user&&<button className="text-button" onClick={openLogin}>登录后，推荐会参考你的喜好 →</button>}
    {error&&<p role="alert">{error}<button className="text-button" onClick={()=>setRevision(n=>n+1)}>重试</button></p>}
    {loading&&!error&&<p role="status" className="personal-caption">正在读取菜单与推荐记录…</p>}
    {shown&&!shown.items.length&&<p className="personal-caption">当前菜单没有符合筛选条件的菜品，可以调整预算、食堂或口味。</p>}
    <div className="personal-grid">{shown?.items.map(d=><article className="personal-card" key={d.id}><Link href={`/dishes/${d.id}?mode=${mode}`} onClick={onLeave} className="personal-cover">{d.image_url?<Image src={d.image_url} alt={`${d.name}菜品示意图`} width={360} height={248} sizes="(max-width: 800px) 45vw, 280px" quality={72} unoptimized={mode==="demo"||d.image_url.startsWith("/demo-food/")}/>:<span><Store size={26}/>暂无图片</span>}</Link><div className="personal-card-copy"><Link href={`/dishes/${d.id}?mode=${mode}`} onClick={onLeave}><strong>{d.name}</strong></Link><span className="personal-price">¥{d.price}</span>{constraints.spice!=="any"&&!d.spice&&d.category!=="drink"&&<small className="spice-pending">辣度待确认 · 请询问窗口</small>}<small>{d.canteen} · {d.location||"窗口待补充"}</small><p>{shown.personalization.active?d.personalReason:"换个选择，看看这道菜"}</p><Link href={`/shop/${d.id}?mode=${mode}`} onClick={onLeave}>进店选菜 <ArrowUpRight size={13}/></Link></div></article>)}</div>
  </section>;
}

export function PersonalizationControls(){
  const {user}=useViewer();const [state,setState]=useState<{owner:string;enabled:boolean}|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[revision,setRevision]=useState(0);
  const owner=user?.id||"";
  useEffect(()=>{let active=true;setState(null);setNotice("");if(owner)userApi("/api/personalization/settings").then(d=>{if(active)setState({owner,enabled:d.enabled});}).catch(()=>{if(active)setNotice("偏好设置读取失败");});return()=>{active=false;};},[owner,revision]);
  async function save(reset=false){
    if(!owner||state?.owner!==owner)return;
    if(reset&&!window.confirm("重置推荐记录？之前的行为、订单和评价将不再影响推荐；订单和公开评价仍会保留。"))return;
    setBusy(true);setNotice("");
    try{const d=await userApi("/api/personalization/settings",{method:reset?"DELETE":"PATCH",headers:{"Content-Type":"application/json"},...(!reset?{body:JSON.stringify({enabled:!state.enabled})}:{})});if(!reset)setState({owner,enabled:d.enabled});setNotice(reset?"已重置，从现在重新了解你的喜好":"设置已保存");window.dispatchEvent(new Event("personalization-updated"));}catch(e){setNotice(e instanceof Error?e.message:"设置失败");}finally{setBusy(false);}
  }
  return <div className="personal-controls"><button disabled={busy||state?.owner!==owner} aria-pressed={state?.owner===owner&&state.enabled} onClick={()=>void save()}><Heart size={15}/>个性化推荐：{state?.owner===owner?(state.enabled?"已开启":"已关闭"):"读取中"}</button><button disabled={busy||state?.owner!==owner} onClick={()=>void save(true)}>重置推荐记录</button>{notice&&<p role="status">{notice}<button disabled={busy} onClick={()=>setRevision(n=>n+1)}>重新读取</button></p>}<small>开启后参考登录期间的浏览、加购、演示订单和评价。</small></div>;
}
