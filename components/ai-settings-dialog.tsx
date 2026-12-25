"use client";
import { useEffect,useRef,useState } from "react";
import { KeyRound,X,LoaderCircle } from "lucide-react";
import { aiProviders,type AiSettingsView,type PersonalAiInput } from "@/lib/ai-settings-types";
import { userApi } from "./email-login";
export default function AiSettingsDialog({onClose,onSaved}:{onClose:()=>void;onSaved:()=>Promise<void>}){
 const [saved,setSaved]=useState<AiSettingsView|null>(null),[provider,setProvider]=useState<PersonalAiInput["provider"]>("deepseek"),[base,setBase]=useState<string>(aiProviders.deepseek.base),[model,setModel]=useState(""),[protocol,setProtocol]=useState<PersonalAiInput["protocol"]>("chat"),[secret,setSecret]=useState("");
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const root=useRef<HTMLElement>(null),active=useRef(true),lock=useRef(false);
 useEffect(()=>{active.current=true;const previous=document.body.style.overflow,focus=document.activeElement as HTMLElement|null;document.body.style.overflow="hidden";root.current?.querySelector<HTMLElement>("button")?.focus();
  userApi("/api/ai-settings").then((d:AiSettingsView)=>{if(!active.current)return;setSaved(d);if(d.configured){setProvider(d.provider!);setBase(d.base!);setModel(d.model!);setProtocol(d.protocol!);}if(d.error)setError(d.error);}).catch(e=>{if(active.current)setError(e.message);}).finally(()=>{if(active.current)setLoading(false);});
  return()=>{active.current=false;document.body.style.overflow=previous;focus?.focus();};
 },[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!lock.current)onClose();if(e.key==="Tab"){const list=root.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]');if(!list?.length){e.preventDefault();root.current?.focus();return;}const first=list[0],last=list[list.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};document.addEventListener("keydown",key);return()=>document.removeEventListener("keydown",key);},[onClose]);
 const changed=!saved?.configured||provider!==saved.provider||base!==saved.base||model!==saved.model||protocol!==saved.protocol||!!secret;
 const needsKey=!saved?.configured||provider!==saved.provider||base!==saved.base;
 async function action(type:"save"|"test"|"delete"){
  if(lock.current)return;if(type==="delete"&&!window.confirm("删除个人API配置？之后需要重新配置才能使用AI推荐。"))return;
  lock.current=true;setBusy(true);setError("");setNotice("");
  try{
   const d=await userApi(type==="test"?"/api/ai-settings/test":"/api/ai-settings",{method:type==="save"?"PUT":type==="test"?"POST":"DELETE",...(type==="save"?{headers:{"Content-Type":"application/json"},body:JSON.stringify({provider,base,model,protocol,...(secret?{key:secret}:{})})}:{})});
   if(!active.current)return;
   setSecret("");
   if(type==="test"){setSaved(s=>s?{...s,testedAt:d.testedAt}:s);setNotice(`连接测试通过（${d.protocol}），已校验结构化输出。`);}
   else {setSaved(d);if(type==="save"){setBase(d.base);setNotice("配置已加密保存，尚未进行连接测试。");}else{setNotice("个人API配置已删除。");setModel("");}}
   await onSaved();
  }catch(e){if(active.current){setSecret("");setError(e instanceof Error?e.message:"操作失败，请重试。");}}finally{lock.current=false;if(active.current)setBusy(false);}
 }
 return <div className="api-settings-backdrop"><section className="api-settings-dialog" ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="api-settings-title"><header><div><KeyRound size={20}/><h2 id="api-settings-title">我的 API</h2></div><button className="icon-button" disabled={busy} onClick={onClose} aria-label="关闭API设置"><X size={20}/></button></header>
 <p>使用你自己的接口和额度。密钥仅加密保存在服务端，保存后不能查看原文。</p>
 {loading?<p role="status">正在读取配置…</p>:<fieldset disabled={busy}><label>平台<select aria-label="平台" value={provider} onChange={e=>{const p=e.target.value as PersonalAiInput["provider"];setProvider(p);setModel("");setBase(aiProviders[p].base);setProtocol(aiProviders[p].protocol);setSecret("");setNotice("");}}>{Object.entries(aiProviders).map(([id,p])=><option key={id} value={id}>{p.label}</option>)}</select></label>
 <label>接口地址<input value={base} disabled={provider!=="custom"} onChange={e=>setBase(e.target.value)} placeholder="https://api.example.com/v1" maxLength={500}/></label>
 <label>模型名称<input value={model} onChange={e=>setModel(e.target.value)} placeholder="填写平台提供的模型名称" maxLength={100}/></label>
 <label>协议<select aria-label="协议" value={protocol} onChange={e=>setProtocol(e.target.value as PersonalAiInput["protocol"])}><option value="chat">Chat Completions</option><option value="responses">Responses</option><option value="auto">自动（最多尝试两种协议）</option></select></label>
 <label>API 密钥<input type="password" value={secret} onChange={e=>setSecret(e.target.value)} autoComplete="new-password" spellCheck={false} maxLength={4096} placeholder={needsKey?"请输入自己的API密钥":"已配置；留空保留，仅在替换时填写"}/></label>
 <small>自定义地址只支持公网HTTPS域名、443端口；更换平台或地址需重新填写密钥。</small>
 {saved?.configured&&<p className="api-saved-state">{changed?"有未保存的修改，请先保存再测试。":saved.testedAt?"当前保存配置曾通过连接测试。":"当前配置已保存，尚未测试。"}</p>}
 <footer><button className="primary-button" disabled={!base.trim()||!model.trim()||(needsKey&&!secret)} onClick={()=>void action("save")}>{busy?<LoaderCircle size={15} className="spin"/>:null}保存配置</button><button className="secondary-button" disabled={!saved?.configured||changed} onClick={()=>void action("test")}>测试已保存配置</button>{saved?.configured&&<button className="text-button" onClick={()=>void action("delete")}>删除配置</button>}</footer>
 <small>连接测试会发起最多两次小规模请求，可能消耗你自己的API额度。</small></fieldset>}
 {error&&<p className="error-banner" role="alert">{error}</p>}{notice&&<p className="api-settings-notice" role="status">{notice}</p>}
 </section></div>;
}
