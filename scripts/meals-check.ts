import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { saveMealPreset,listMealPresets,deleteMealPreset } from "../lib/meal-presets";
import { defaultComposition,compositionSchema,mealCategories,type BundleRecommendation } from "../lib/meal-types";
import { pgSql } from "../lib/cloudbase-pg";
import { readRecommendation } from "../lib/recommend-stream";
import { defaultConstraints,type MenuItem } from "../lib/types";
loadEnvConfig(process.cwd());
async function main(){
  const user=`meal-check-${randomUUID()}`,other=`meal-check-${randomUUID()}`;let checks=0;
  try{
    const p=await saveMealPreset(user,{name:"验收午餐",composition:defaultComposition});assert.ok(p.id);checks++;
    assert.equal((await listMealPresets(user))[0].id,p.id);assert.deepEqual(await listMealPresets(other),[]);checks++;
    await assert.rejects(()=>saveMealPreset(other,{name:"伪造修改",composition:defaultComposition},p.id),(e:unknown)=>(e as {status:number}).status===404);checks++;
    await assert.rejects(()=>deleteMealPreset(other,p.id),(e:unknown)=>(e as {status:number}).status===404);checks++;
    await saveMealPreset(user,{name:"修改后的午餐",composition:{...defaultComposition,main:2}},p.id);assert.equal((await listMealPresets(user))[0].composition.main,2);checks++;
    const creates=await Promise.allSettled(Array.from({length:12},(_,i)=>saveMealPreset(user,{name:`并发模板${i}`,composition:defaultComposition})));assert.equal(creates.filter(x=>x.status==="fulfilled").length,9);assert.equal((await listMealPresets(user)).length,10);checks++;
    await deleteMealPreset(user,p.id);assert.equal((await listMealPresets(user)).length,9);checks++;
    const privacy=await pgSql("select has_table_privilege('anon','public.campus_meal_presets','SELECT') or has_table_privilege('authenticated','public.campus_meal_presets','SELECT') or has_function_privilege('anon','public.save_campus_meal_preset(text,text,jsonb,uuid)','EXECUTE') as exposed");assert.equal(privacy[0].exposed,false);checks++;
    const base=process.env.TEST_URL||"http://localhost:3001";
    const menu=await(await fetch(base+"/api/menu?mode=demo")).json();assert.equal(menu.items.length,120);assert.ok(menu.items.some((x:MenuItem)=>x.category==="main"));checks++;
    const guest=await fetch(base+"/api/meal-presets");assert.equal(guest.status,401);checks++;
    if(process.argv.includes("--ai")){
      assert(process.env.TEST_USER_COOKIE,"TEST_USER_COOKIE must be set locally for an account with personal API configured.");
      const input={mode:"demo",message:"",constraints:{...defaultConstraints,budget:20},recommendationType:"bundle",composition:defaultComposition};
      const controller=new AbortController(),progress:string[]=[];
      const response=await fetch(base+"/api/recommend",{method:"POST",headers:{Origin:base,"Content-Type":"application/json",Accept:"text/event-stream",Cookie:process.env.TEST_USER_COOKIE!},body:JSON.stringify(input),signal:AbortSignal.timeout(55000)});
      const result=await readRecommendation(response,p=>progress.push(p.stage),controller.signal);
      assert.equal(result.status,"ok");assert.equal(result.engine,"ai");assert.ok(result.bundles?.length);checks++;
      for(const bundle of result.bundles!){assert.ok(bundle.totalCents<=2000);const counts={main:0,snack:0,drink:0,soup:0,dessert:0};let total=0;for(const row of bundle.items){const dish=menu.items.find((x:MenuItem)=>x.id===row.dish.id);assert.ok(dish);assert.equal(dish.price,row.dish.price);counts[dish.category as typeof mealCategories[number]]+=row.quantity;total+=Math.round(dish.price*100)*row.quantity;}assert.deepEqual(compositionSchema.parse(counts),defaultComposition);assert.equal(total,bundle.totalCents);}checks++;
      assert.equal(progress[0],"understanding");assert.ok(progress.includes("composing"));assert.equal(progress.at(-1),"complete");checks++;
      console.log(`Actual AI returned ${result.bundles!.length} verified meal sets with live progress.`);
    }
    console.log(`Real meal preset and menu checks passed: ${checks}. No user credentials were printed.`);
  }catch(error){console.error(JSON.stringify({lastPassedCheck:checks,errorType:error instanceof Error?error.name:"unknown",status:(error as {status?:number}).status}));throw error;}finally{await pgSql("delete from public.campus_meal_presets where user_id=$1",[user]);console.log("Temporary meal presets cleaned up.");}
}
main().catch(()=>{console.error("Meal checks failed. Check migration, local server and AI configuration; no private data is printed.");process.exitCode=1;});
