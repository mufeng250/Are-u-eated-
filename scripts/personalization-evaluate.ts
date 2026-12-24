import { writeFile,mkdir } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { buildProfile,rankPersonal } from "../lib/personalization-engine";
import { filterMenu } from "../lib/engine";
import { defaultConstraints,type MenuItem } from "../lib/types";
async function main(){
 const at=new Date().toISOString(),menu:MenuItem[]=Array.from({length:12},(_,i)=>({id:`fixture-${i}`,name:`测试饭${i}`,price:8+i,canteen:"测试食堂",location:`1楼 · 测试窗口${i}`,category:"main",spice:null,ingredients:[],ingredients_verified:false,source_id:"evaluation",source_label:"合成评估夹具",verified_at:at}));
 const rows=(["view","cart","order","like"] as const).map(kind=>{
  const wanted=menu[9],p=buildProfile(menu,[{dishId:wanted.id,kind,at}],"live"),eligible=filterMenu(menu,{...defaultConstraints,budget:20}),old=[...eligible].sort((a,b)=>a.price!-b.price!).slice(0,3),next=rankPersonal(eligible,p,"live").slice(0,3);
  assert(next.some(d=>d.id===wanted.id));assert(next.every(d=>d.price!<=20));
  return {scenario:kind,baselineTargetInTop3:old.some(d=>d.id===wanted.id),personalTargetInTop3:next.some(d=>d.id===wanted.id),withinBudget:true,duplicateCount:next.length-new Set(next.map(d=>d.id)).size};
 });
 const report={kind:"synthetic fixtures, not measured user satisfaction",cases:rows.length,baselineTop3Hits:rows.filter(r=>r.baselineTargetInTop3).length,personalTop3Hits:rows.filter(r=>r.personalTargetInTop3).length,rows};
 await mkdir("docs",{recursive:true});await writeFile("docs/personalization-evaluation.json",JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}
void main();
