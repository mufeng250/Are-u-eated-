import { createHash } from "node:crypto";
import type { MenuItem,Constraints } from "./types";
import { evidence,filterMenu } from "./engine";
import { toCents,yuan } from "./commerce-types";
import { mealCategories,compositionLabel,missingParts,partsOf,type Composition,type BundleRecommendation,type MealCategory } from "./meal-types";
import { storeId,groupStores } from "./stores";
import { matchesFoodKeyword } from "./intent";
import { affinity,type Profile } from "./personalization-engine";
const safeMenu=(menu:MenuItem[],c:Constraints)=>filterMenu(menu,{...c,store:null},[],"bundle").filter(d=>d.meal_kind!=="combo"||d.combo_verified===true);

export const bundlePersonalScore=(c:{items:{dish:MenuItem}[]},p:Profile|undefined,m:"demo"|"live")=>c.items.reduce((sum,i)=>sum+affinity(i.dish,p,m),0)/Math.max(1,c.items.length);
export type BundleKind = "same-store" | "cross-store";
type Candidate = {items:{dish:MenuItem;quantity:number}[];totalCents:number;id:string;kind?:BundleKind};

/** 取餐区域：同一食堂的同一层（食堂3楼）、同一个商圈（商业街）算一个区域 */
export function areaOf(item:{canteen:string;location?:string|null}){
  return (item.location??"").split(/[·｜|]/)[0].trim();
}
export function areaKeyOf(item:{canteen:string;location?:string|null}){
  return item.canteen+"|"+areaOf(item);
}
function groupByArea(items:MenuItem[]){
  const groups=new Map<string,{name:string;items:MenuItem[]}>();
  for(const item of items){
    const key=areaKeyOf(item);
    if(!groups.has(key))groups.set(key,{name:areaOf(item)||"未标注区域",items:[]});
    groups.get(key)!.items.push(item);
  }
  return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,"zh-CN"));
}

/** 自提时跨区域（同一食堂换层）的体力成本：约等于多走 5 分钟，按 ¥8 折算 */
export const AREA_PENALTY_SAME_CANTEEN = 800;
/** 自提时跨食堂（北区↔南区）的体力成本：要横穿校园，按 ¥25 折算 */
export const AREA_PENALTY_CROSS_CANTEEN = 2500;
/** 多跑一家店的「体力成本」，折算成分 */
export const STORE_PENALTY_CENTS = 200;
/** 用户点名了某类食物，但方案里一件都没命中：直接压到最后 */
export const NO_HIT_PENALTY = 3000;
/** 一份方案里同一类食物出现两次（两个汉堡）的惩罚 */
export const DUP_KEYWORD_PENALTY = 500;

/** 候选排序分：越低越好。价格 + 跑店成本 + 同类重复惩罚 - 命中偏好奖励 */
export function preferenceScore(candidate:{items:{dish:MenuItem}[];totalCents:number},keywords:string[]=[],fulfillment:"pickup"|"delivery"="delivery"){
  const stores=new Set(candidate.items.map(i=>i.dish.location??"")).size;
  const hits=candidate.items.filter(i=>matchesFoodKeyword(i.dish.name,keywords)).length;
  const keywordCost=keywords.length===0?0:hits===0?NO_HIT_PENALTY:Math.max(0,hits-1)*DUP_KEYWORD_PENALTY-150;
  // 自提才把"跑腿"算进成本；外卖有配送，跨区不值钱
  let walkCost=0;
  if(fulfillment==="pickup"){
    const canteens=new Set(candidate.items.map(i=>i.dish.canteen)).size;
    const areas=new Set(candidate.items.map(i=>areaKeyOf(i.dish))).size;
    walkCost=(Math.max(1,canteens)-1)*AREA_PENALTY_CROSS_CANTEEN
      + Math.max(0,areas-Math.max(1,canteens))*AREA_PENALTY_SAME_CANTEEN;
  }
  return candidate.totalCents
    +(Math.max(1,stores)-1)*STORE_PENALTY_CENTS
    +walkCost
    +keywordCost;
}

function orderByPreference(list:Candidate[],keywords:string[],fulfillment:"pickup"|"delivery"="delivery"){
  return [...list].sort((a,b)=>preferenceScore(a,keywords,fulfillment)-preferenceScore(b,keywords,fulfillment)||a.id.localeCompare(b.id));
}

/** 加料、小料、餐盒这类不是"菜"的 SKU，拼装时排除 */
const JUNK = /加料|小料|加粉|加面|餐盒|打包|纸巾|餐具/;

function diverse(plans:Candidate[],limit:number,profile?:Profile,mode:"demo"|"live"="live"){
  const groups=new Map<string,Candidate[]>();
  for(const plan of [...plans].sort((a,b)=>bundlePersonalScore(b,profile,mode)-bundlePersonalScore(a,profile,mode)||a.totalCents-b.totalCents||a.id.localeCompare(b.id))){
    const key=(plan.items.find(i=>i.dish.category==="main")||plan.items[0]).dish.id;
    if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push(plan);
  }
  const result:Candidate[]=[];
  while(result.length<limit){let added=false;for(const rows of groups.values()){if(rows.length){result.push(rows.shift()!);added=true;if(result.length===limit)break;}}if(!added)break;}
  return result;
}
export function bundleId(items:Candidate["items"],mode:"demo"|"live"){
  return createHash("sha256").update(JSON.stringify([mode,...items.map(i=>[i.dish.id,i.quantity]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))])).digest("hex");
}

/**
 * 同店候选（策略 A）。
 * ① 一条套餐 SKU 自身的组成就覆盖需求（套餐5=汉堡+薯条+可乐 → 直接命中）
 * ② 同一家店里逐格取最便宜的单品，凑齐整个 composition
 * 两者都要求：总价 ≤ 预算、不跨店。
 */
export function sameStoreCandidates(menu:MenuItem[],constraints:Constraints,composition:Composition,mode:"demo"|"live",seen:string[]=[],scope:"store"|"area"="store",profile?:Profile){
  const eligible=safeMenu(menu,constraints).filter(i=>toCents(i.price)!==null&&!JUNK.test(i.name));
  const budget=constraints.budget===null?0:Math.floor(constraints.budget*100+0.000001);
  const bucket=new Map<string,Candidate>();
  const missingSet=new Set<MealCategory>();

  const groups=scope==="area"
    ? groupByArea(eligible)
    : groupStores(eligible,mode).map(s=>({name:s.name,items:s.items}));
  for(const shop of groups){
    // ① 单 SKU 即成整餐
    for(const dish of shop.items){
      const parts=partsOf(dish);
      if(!Object.keys(parts).length)continue;
      const miss=missingParts(parts,composition);
      if(!miss.length&&Object.entries(parts).some(([k,n])=>(n||0)!==composition[k as keyof Composition]))continue;
      if(miss.length){for(const k of miss)missingSet.add(k);continue;}
      const cents=toCents(dish.price)!;
      if(cents>budget)continue;
      const items=[{dish,quantity:1}];
      const id=bundleId(items,mode);
      if(!bucket.has(id))bucket.set(id,{id,items,totalCents:cents,kind:"same-store"});
    }
    // ② 同店逐格拼
    const picked:{dish:MenuItem;quantity:number}[]=[];
    let total=0,complete=true;
    for(const k of mealCategories){
      const need=composition[k];
      if(!need)continue;
      const pool=shop.items
        .filter(d=>d.category===k&&d.meal_kind!=="combo")
        .sort((a,b)=>affinity(b,profile,mode)-affinity(a,profile,mode)||toCents(a.price)!-toCents(b.price)!||a.id.localeCompare(b.id));
      if(!pool.length){complete=false;missingSet.add(k);break;}
      picked.push({dish:pool[0],quantity:need});
      total+=toCents(pool[0].price)!*need;
    }
    if(complete&&picked.length&&total<=budget){
      const merged:typeof picked=[];
      for(const row of picked){
        const hit=merged.find(m=>m.dish.id===row.dish.id);
        if(hit)hit.quantity+=row.quantity;
        else merged.push({dish:row.dish,quantity:row.quantity});
      }
      const id=bundleId(merged,mode);
      if(!bucket.has(id))bucket.set(id,{id,items:merged,totalCents:total,kind:"same-store"});
    }
  }

  const all=[...bucket.values()].filter(c=>!seen.includes(c.id));
  return {candidates:diverse(all,60,profile,mode),missing:[...missingSet],exhausted:bucket.size>0&&all.length===0,kind:"same-store" as BundleKind};
}

/** 跨店候选（策略 B，原逻辑保留）：各分类池按价格取，允许跨店组合 */
export function bundleCandidates(menu:MenuItem[],constraints:Constraints,composition:Composition,mode:"demo"|"live",seen:string[]=[],profile?:Profile){
  const eligible=safeMenu(menu,constraints).filter(i=>toCents(i.price)!==null&&!JUNK.test(i.name));
  const pools=Object.fromEntries(mealCategories.map(k=>[k,eligible.filter(i=>i.category===k).sort((a,b)=>affinity(b,profile,mode)-affinity(a,profile,mode)||toCents(a.price)!-toCents(b.price)!||a.id.localeCompare(b.id))]));
  const missing=mealCategories.filter(k=>composition[k]>0&&!pools[k].length);
  if(missing.length)return {candidates:[] as Candidate[],missing,exhausted:false,kind:"cross-store" as BundleKind};
  const budget=constraints.budget===null?0:Math.floor(constraints.budget*100+0.000001);
  let plans:Candidate[]=[{items:[],totalCents:0,id:""}];
  const slots=mealCategories.flatMap(k=>Array.from({length:composition[k]},()=>k));
  // Reserve the cheapest possible remaining slots so pruning cannot reject all
  // feasible plans merely because an early slot had a wide price range.
  for(let index=0;index<slots.length;index++){
    const reserve=slots.slice(index+1).reduce((sum,k)=>sum+Math.min(...pools[k].map(d=>toCents(d.price)!)),0);
    const unique=new Map<string,Candidate>();
    for(const plan of plans)for(const dish of pools[slots[index]]){
      const totalCents=plan.totalCents+toCents(dish.price)!;
      if(totalCents+reserve>budget)continue;
      const items=plan.items.map(i=>({...i})),existing=items.find(i=>i.dish.id===dish.id);
      if(existing)existing.quantity++;else items.push({dish,quantity:1});
      const id=bundleId(items,mode);unique.set(id,{id,items,totalCents,kind:"cross-store"});
    }
    plans=diverse([...unique.values()],256,profile,mode);
    if(!plans.length)break;
  }
  const unseen=plans.filter(p=>!seen.includes(p.id));
  return {candidates:diverse(unseen,80,profile,mode),missing,exhausted:plans.length>0&&!unseen.length,kind:"cross-store" as BundleKind};
}

/**
 * 以指定店为锚的候选。
 * 用于「饮料我一定要蜜雪冰城的」这类需求：锚点店能提供的格子用它自己最便宜的，
 * 其余格子从全场取（可跨店），因为该店可能只卖饮料。
 * keywords 用来在别的店里优先挑用户点名想吃的东西（如「汉堡」）。
 */
export function anchoredCandidates(
  menu:MenuItem[],constraints:Constraints,composition:Composition,mode:"demo"|"live",
  anchorStore:string,keywords:string[]=[],seen:string[]=[],sameArea=false,profile?:Profile,
){
  const pool=safeMenu(menu,constraints).filter(i=>toCents(i.price)!==null&&!JUNK.test(i.name));
  const budget=constraints.budget===null?0:Math.floor(constraints.budget*100+0.000001);
  const shops=groupStores(pool,mode);
  const anchor=shops.find(s=>s.name===anchorStore);
  if(!anchor)return null;
  // 自提时，锚点店只能和"同一个区域"的店搭配，否则顾客要跨楼跑
  const areaKey=anchor.items.length?areaKeyOf(anchor.items[0]):"";
  const eligible=sameArea?pool.filter(i=>areaKeyOf(i)===areaKey):pool;
  const rank=(a:MenuItem,b:MenuItem)=>{
    const ka=matchesFoodKeyword(a.name,keywords)?0:1;
    const kb=matchesFoodKeyword(b.name,keywords)?0:1;
    return ka-kb||affinity(b,profile,mode)-affinity(a,profile,mode)||toCents(a.price)!-toCents(b.price)!||a.id.localeCompare(b.id);
  };
  // 这里不过滤 combo：麻辣烫套餐这类 SKU 本身就是主食位，排除掉就永远选不到
  const poolOf=(items:MenuItem[],k:string)=>items.filter(d=>d.category===k).sort(rank);
  const choices:MenuItem[][]=[];
  for(const k of mealCategories){
    if(!composition[k])continue;
    const mine=poolOf(anchor.items,k);
    const others=poolOf(eligible,k);
    const cheapest=(rows:MenuItem[])=>[...rows].sort((a,b)=>toCents(a.price)!-toCents(b.price)!)[0];
    const list=[...new Map([...mine.slice(0,2),cheapest(mine),...others.slice(0,2),cheapest(others)].filter((d):d is MenuItem=>!!d).map(d=>[d.id,d])).values()];
    if(!list.length)return null;
    choices.push(list);
  }
  const bucket=new Map<string,Candidate>();
  const walk=(i:number,acc:MenuItem[])=>{
    if(i===choices.length){
      const merged:{dish:MenuItem;quantity:number}[]=[];
      for(const dish of acc){
        const need=composition[dish.category as keyof Composition]||1;
        const hit=merged.find(m=>m.dish.id===dish.id);
        if(hit)hit.quantity+=need;else merged.push({dish,quantity:need});
      }
      const total=merged.reduce((sum,r)=>sum+toCents(r.dish.price)!*r.quantity,0);
      if(total>budget)return;
      if(!merged.some(r=>(r.dish.location??"").includes(anchorStore)))return;
      const id=bundleId(merged,mode);
      if(!bucket.has(id))bucket.set(id,{id,items:merged,totalCents:total,kind:"cross-store"});
      return;
    }
    for(const dish of choices[i])walk(i+1,[...acc,dish]);
  };
  walk(0,[]);
  const all=[...bucket.values()].filter(c=>!seen.includes(c.id));
  const hits=(c:Candidate)=>c.items.filter(i=>matchesFoodKeyword(i.dish.name,keywords)).length;
  const ordered=[...all].sort((a,b)=>hits(b)-hits(a)||a.totalCents-b.totalCents||a.id.localeCompare(b.id));
  return {candidates:ordered.slice(0,60),missing:[] as MealCategory[],exhausted:false,kind:"cross-store" as BundleKind};
}

/**
 * 编排：同店优先，但保证"有得选"。
 * 先放同店方案（一家店拿齐），不足 3 个时用跨店方案补足——
 * 既不会"明明有一家店的套餐却去三家拼"，也不会只剩 1 个选择。
 */
const anchorLimit=12; // 锚点路径多留几个候选，AI 才有得挑
const candidatePool=12; // 统一返回上限：主推荐挑 3 个，剩下的当备选，AI 也有得排
export function planBundles(menu:MenuItem[],constraints:Constraints,composition:Composition,mode:"demo"|"live",seen:string[]=[],limit=3,opts?:{anchorStore?:string|null;keywords?:string[];fulfillment?:"pickup"|"delivery";profile?:Profile}){
  const keywords=opts?.keywords??[];
  const profile=opts?.profile;
  const pickup=opts?.fulfillment==="pickup";
  const fulfillment=opts?.fulfillment??"delivery";
  if(opts?.anchorStore){
    // 锚点：全域永远作为底池，同区方案并进来靠前（走到哪一步都不丢用户点名要的东西）
    const far=anchoredCandidates(menu,constraints,composition,mode,opts.anchorStore,keywords,seen,false,profile);
    const near=anchoredCandidates(menu,constraints,composition,mode,opts.anchorStore,keywords,seen,true,profile);
    if(far?.candidates.length||near?.candidates.length){
      const merged=[...(near?.candidates??[])];
      for(const p of far?.candidates??[])if(!merged.some(m=>m.id===p.id))merged.push(p);
      return {
        candidates:orderByPreference(merged,keywords,fulfillment).sort((a,b)=>(preferenceScore(a,keywords,fulfillment)-bundlePersonalScore(a,profile,mode)*50)-(preferenceScore(b,keywords,fulfillment)-bundlePersonalScore(b,profile,mode)*50)).slice(0,anchorLimit),
        missing:[],exhausted:false,kind:"cross-store" as BundleKind,
      };
    }
  }
  if(opts?.anchorStore)return {candidates:[] as Candidate[],missing:[] as MealCategory[],exhausted:false,kind:"cross-store" as BundleKind};
  // 自提：先算同区，再把全域方案并进来——同区天然便宜（有惩罚分），但用户要的东西若只在别处，仍然给得出
  const same=sameStoreCandidates(menu,constraints,composition,mode,seen,pickup?"area":"store",profile);
  const cross=bundleCandidates(menu,constraints,composition,mode,seen,profile);
  // 同店方案不是"独占"：始终把跨店方案并进来，主推荐挑 3 个，剩下的当备选
  const merged:Candidate[]=[...same.candidates];
  for(const plan of cross.candidates){
    if(merged.some(m=>m.id===plan.id))continue;
    merged.push(plan);
  }
  if(!merged.length){
    return {candidates:[],missing:same.missing.length?same.missing:cross.missing,exhausted:same.exhausted||cross.exhausted,kind:"cross-store" as BundleKind};
  }
  const ordered=orderByPreference(merged,keywords,fulfillment).sort((a,b)=>(preferenceScore(a,keywords,fulfillment)-bundlePersonalScore(a,profile,mode)*50)-(preferenceScore(b,keywords,fulfillment)-bundlePersonalScore(b,profile,mode)*50)).slice(0,candidatePool);
  return {
    candidates:ordered,
    missing:same.missing.length?same.missing:cross.missing,
    exhausted:cross.exhausted&&same.exhausted,
    kind:ordered.some(c=>c.kind==="same-store")?"same-store" as BundleKind:"cross-store" as BundleKind,
  };
}

/**
 * 策略 C「更多配菜」：锁定主推荐的主食，把剩下的预算尽量花掉——
 * 先求"加得起几样"，再求"这几样尽量好"（同类里挑贵的，但不超预算）。
 * 主食如果已经把预算吃光，返回空数组，由调用方提示"预算不足"。
 */
export function betterSidesVariants(
  menu:MenuItem[],constraints:Constraints,composition:Composition,mode:"demo"|"live",
  mainId:string,profile?:Profile,
):{candidate:Candidate;filled:MealCategory[];spent:number;remaining:number}[]{
  const eligible=safeMenu(menu,constraints).filter(i=>toCents(i.price)!==null&&!JUNK.test(i.name));
  const main=eligible.find(i=>i.id===mainId);
  if(!main)return [];
  const budget=constraints.budget===null?Number.MAX_SAFE_INTEGER:Math.floor(constraints.budget*100+0.000001);
  const mainQty=Math.max(1,composition.main);
  const mainCost=toCents(main.price)!*mainQty;
  const remaining=budget-mainCost;
  const others=mealCategories.filter(k=>k!=="main"&&composition[k]>0);
  const pools:Record<string,MenuItem[]>=Object.fromEntries(others.map(k=>[
    k,eligible.filter(i=>i.category===k).sort((a,b)=>affinity(b,profile,mode)-affinity(a,profile,mode)||toCents(a.price)!-toCents(b.price)!||a.id.localeCompare(b.id)),
  ]));
  // 只有一类里有东西，才可能加这一类
  const usable=others.filter(k=>pools[k].length>0);
  if(!usable.length||remaining<=0)return [];
  const out:{candidate:Candidate;filled:MealCategory[];spent:number;remaining:number}[]=[];
  for(let mask=0;mask<(1<<usable.length);mask++){
    const subset=usable.filter((_,i)=>(mask>>i)&1);
    const items=[{dish:main,quantity:mainQty}];
    let total=mainCost,ok=true;
    for(const k of subset){
      // 预算内挑这一类里最贵的（=尽量吃好）
      const pick=pools[k].filter(i=>total+toCents(i.price)!<=budget).sort((a,b)=>toCents(b.price)!-toCents(a.price)!)[0];
      if(!pick){ok=false;break;}
      items.push({dish:pick,quantity:1});
      total+=toCents(pick.price)!;
    }
    if(!ok)continue;
    const merged=items.map(i=>({dish:i.dish,quantity:i.quantity}));
    out.push({candidate:{id:bundleId(merged,mode),items:merged,totalCents:total,kind:"same-store"},filled:subset,spent:total,remaining:budget-total});
  }
  const seenIds=new Set<string>();
  return out
    .filter(v=>{if(seenIds.has(v.candidate.id))return false;seenIds.add(v.candidate.id);return true;})
    .sort((a,b)=>b.filled.length-a.filled.length||b.candidate.totalCents-a.candidate.totalCents);
}

export function materializeBundle(candidate:Candidate,constraints:Constraints,composition:Composition,mode:"demo"|"live",fulfillment:"pickup"|"delivery"="delivery"):BundleRecommendation{
  const storeCount=new Set(candidate.items.map(i=>storeId(i.dish,mode))).size;
  const areas=[...new Set(candidate.items.map(i=>areaOf(i.dish)))];
  const canteens=[...new Set(candidate.items.map(i=>i.dish.canteen))];
  const combos=candidate.items.filter(i=>Object.keys(partsOf(i.dish)).length>1);
  const matches=[compositionLabel(composition),"商品合计 ¥"+yuan(candidate.totalCents)+"，不含配送费",storeCount>1?(storeCount+"个窗口，分别结算"):"同一窗口，单店结算"];
  if(areas.length>1){
    matches.push(fulfillment==="pickup"
      ? "跨 "+areas.length+" 个区域取餐（"+areas.join("、")+"）"+(canteens.length>1?"，还跨了校区":"")
      : "分 "+areas.length+" 个区域配送（"+areas.join("、")+"）");
  }
  if(combos.length)matches.push("含现成套餐：" + combos.map(i=>i.dish.name).join("、"));
  return {id:candidate.id,items:candidate.items.map(i=>({dish:evidence(i.dish,constraints),quantity:i.quantity})),totalCents:candidate.totalCents,storeCount,areas,areaCount:areas.length,matches,reason:matches.join("；")+"。",kind:candidate.kind};
}
