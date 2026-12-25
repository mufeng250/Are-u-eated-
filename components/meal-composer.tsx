"use client";
import { useEffect,useRef,useState } from "react";
import { Plus,Minus,Save,Trash2,SlidersHorizontal } from "lucide-react";
import { mealCategories,categoryLabels,compositionLabel,compositionSchema,type Composition,type MealPreset } from "@/lib/meal-types";
import { userApi } from "./email-login";
import { useViewer } from "./user-provider";
import FilterDropdown from "./filter-dropdown";
export default function MealComposer({type,composition,onType,onChange,disabled,fulfillment="pickup"}:{type:"single"|"bundle";composition:Composition;onType:(type:"single"|"bundle")=>void;onChange:(composition:Composition)=>void;disabled:boolean;fulfillment?:"pickup"|"delivery"}){
  const {user,openLogin}=useViewer();
  const [presets,setPresets]=useState<MealPreset[]>([]),[selected,setSelected]=useState(""),[name,setName]=useState(""),[owner,setOwner]=useState(""),[error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0);
  const userRef=useRef(user?.id);userRef.current=user?.id;
  useEffect(()=>{
    let active=true;setPresets([]);setSelected("");setName("");setOwner("");setError("");setNotice("");setBusy(false);
    if(!user)return;setLoading(true);const uid=user.id;
    userApi("/api/meal-presets").then(d=>{if(active){setPresets(d.presets);setOwner(uid);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[user?.id,revision]);
  const available=user&&owner===user.id?presets:[],total=Object.values(composition).reduce((a,b)=>a+b,0);
  async function save(update:boolean){
    if(!user){openLogin();return;}if(!name.trim()){setError("请给预设起一个名字。");return;}
    const uid=user.id;setBusy(true);setError("");setNotice("");
    try{const data=await userApi(update?`/api/meal-presets/${selected}`:"/api/meal-presets",{method:update?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name.trim(),composition})});
      if(userRef.current!==uid)return;setOwner(uid);setPresets(old=>[data.preset,...old.filter(p=>p.id!==data.preset.id)]);setSelected(data.preset.id);setNotice("预设已保存到账号，可跨设备读取。");
    }catch(e){if(userRef.current===uid)setError(e instanceof Error?e.message:"保存失败。");}finally{if(userRef.current===uid)setBusy(false);}
  }
  async function remove(){
    if(!user||!selected||!window.confirm("删除这个套餐预设？当前临时组成会保留。"))return;
    const uid=user.id;setBusy(true);setError("");
    try{await userApi(`/api/meal-presets/${selected}`,{method:"DELETE"});if(userRef.current!==uid)return;setPresets(old=>old.filter(p=>p.id!==selected));setSelected("");setName("");setNotice("已删除预设，当前组成仍可临时使用。");}
    catch(e){if(userRef.current===uid)setError(e instanceof Error?e.message:"删除失败。");}finally{if(userRef.current===uid)setBusy(false);}
  }
  return <div className="meal-config"><div className="recommendation-tabs" aria-label="推荐方式"><button type="button" className={type==="single"?"active":""} disabled={disabled} onClick={()=>onType("single")}>单品推荐</button><button type="button" className={type==="bundle"?"active":""} disabled={disabled} onClick={()=>onType("bundle")}>套餐推荐 <SlidersHorizontal size={13}/></button></div>
    {type==="bundle"&&<div className="composition-panel"><div className="composition-heading"><strong>这一餐，自己搭</strong><span>{total}/6 份 · 按整餐预算</span></div><div className="composition-counts">{mealCategories.map(k=><div className="composition-row" key={k}><span>{categoryLabels[k]}</span><div className="quantity-control"><button type="button" disabled={disabled||composition[k]===0||total===1} aria-label={`减少${categoryLabels[k]}`} onClick={()=>onChange({...composition,[k]:composition[k]-1})}><Minus size={13}/></button><b>{composition[k]}</b><button type="button" className="quantity-plus" disabled={disabled||total>=6} aria-label={`增加${categoryLabels[k]}`} onClick={()=>onChange({...composition,[k]:composition[k]+1})}><Plus size={13}/></button></div></div>)}</div><p className="composition-summary">{compositionLabel(composition)}<br/><small>{fulfillment==="pickup"?"自提：尽量在同一区域搭配（跨区会标注要跑几趟）；预算不含配送费。":"外卖：可分店搭配，结算仍按店家分别进行；预算不含配送费。"}</small></p>
      <div className="preset-tools">{user?<><FilterDropdown label="我的预设" disabled={disabled||busy||loading} value={available.some(p=>p.id===selected)?selected:""} options={[{value:"",label:loading?"正在读取预设…":"临时组成"},...available.map(p=>({value:p.id,label:p.name}))]} onChange={id=>{setSelected(id);setNotice("");setError("");const p=available.find(p=>p.id===id);if(p){setName(p.name);onChange(compositionSchema.parse(p.composition));}else setName("");}}/><input className="preset-name" aria-label="套餐预设名称" placeholder="给这份搭配起个名字" maxLength={20} disabled={disabled||busy} value={owner===user.id?name:""} onChange={e=>{setOwner(user.id);setName(e.target.value);}}/><button type="button" className="text-button" disabled={disabled||busy||!name.trim()||available.length>=10} onClick={()=>void save(false)}><Save size={13}/>另存预设</button>{selected&&<><button type="button" className="text-button" disabled={disabled||busy||!name.trim()} onClick={()=>void save(true)}>保存修改</button><button type="button" className="icon-button" aria-label="删除预设" disabled={disabled||busy} onClick={()=>void remove()}><Trash2 size={14}/></button></>}</>:<button type="button" className="text-button" disabled={disabled} onClick={openLogin}>登录后保存预设，跨设备使用 →</button>}</div>
      {error&&<p className="preset-error" role="alert">{error}<button type="button" className="text-button" disabled={busy} onClick={()=>setRevision(v=>v+1)}>重新读取</button></p>}{notice&&<p className="preset-notice" role="status">{notice}</p>}
    </div>}
  </div>;
}
