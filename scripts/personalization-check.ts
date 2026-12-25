import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { pgSql } from "../lib/cloudbase-pg";
import { getMenu } from "../lib/db";
import { readPersonalSignals,loadPersonal,recordEvent,setPersonalSettings,resetPersonal } from "../lib/personalization";
loadEnvConfig(process.cwd());
async function main(){
 const user=`personal-check-${randomUUID()}`,other=`personal-check-${randomUUID()}`;let checks=0;
 const ok=(name:string)=>{checks++;console.log(`PASS ${name}`);};
 try{
  const menu=await getMenu("demo"),dish=menu.find(d=>d.price!==null)!;assert(dish);const e={id:randomUUID(),mode:"demo",dishId:dish.id,kind:"view"};
  await recordEvent(user,e);assert.equal((await recordEvent(user,e))[0].recorded,false);ok("idempotent behavior writes");
  await Promise.all(Array.from({length:6},()=>recordEvent(user,{...e,id:randomUUID(),kind:"cart"})));
  const rows=await pgSql("select kind,count(*)::int n from public.personal_events where user_id=$1 group by kind",[user]);assert.equal(rows.find((r:{kind:string})=>r.kind==="cart").n,2);ok("concurrent daily cart limit");
  const signals=await readPersonalSignals(user,"demo");assert.equal(signals.length,3);
  const profile=await loadPersonal(user,menu,"demo");assert.equal(profile.profile?.count,3);assert(profile.status.active);ok("real database profile reread");
  const oid=randomUUID();await pgSql("insert into public.campus_orders(id,user_id,idempotency_key,request_hash,mode,status,data) values($1::uuid,$2,$3::uuid,'private-check','demo','pending','{}'::jsonb)",[oid,user,randomUUID()]);
  await pgSql("insert into public.campus_order_items(order_id,dish_id,data) values($1::uuid,$2,'{}'::jsonb)",[oid,dish.id]);assert.equal((await loadPersonal(user,menu,"demo")).profile?.count,3);ok("pending order is not a positive signal");
  await pgSql("update public.campus_orders set status='paid_demo',paid_at=now() where id=$1::uuid and status='pending'",[oid]);assert.equal((await loadPersonal(user,menu,"demo")).profile?.count,4);ok("paid order derived from private server records once");
  assert.equal((await loadPersonal(other,menu,"demo")).status.active,false);assert.equal((await loadPersonal(user,await getMenu("live"),"live")).status.active,false);ok("account and dataset isolation");
  await setPersonalSettings(user,false);assert.equal((await recordEvent(user,{...e,id:randomUUID()}))[0].recorded,false);assert.equal((await loadPersonal(user,menu,"demo")).status.active,false);ok("disabled tracking and personalization");
  await setPersonalSettings(user,true);await resetPersonal(user);assert.equal((await loadPersonal(user,menu,"demo")).status.active,false);assert.equal((await pgSql("select count(*)::int n from public.personal_events where user_id=$1",[user]))[0].n,0);ok("atomic reset and baseline");
  await assert.rejects(()=>recordEvent(user,{...e,id:randomUUID(),mode:"live"}));ok("reject wrong-mode dish");
  const access=await pgSql("select has_table_privilege('anon','public.personal_events','SELECT') as a,has_table_privilege('authenticated','public.personal_settings','UPDATE') as b,has_function_privilege('anon','public.record_personal_event(text,uuid,text,text,text)','EXECUTE') as c");assert.equal(access[0].a,false);assert.equal(access[0].b,false);assert.equal(access[0].c,false);ok("private table and function grants");
  console.log(`${checks} CloudBase personalization checks passed. Temporary data cleaned in finally.`);
 }finally{await pgSql("delete from public.campus_orders where user_id=any($1::text[])",[[user,other]]);await pgSql("delete from public.personal_events where user_id=any($1::text[])",[[user,other]]);await pgSql("delete from public.personal_settings where user_id=any($1::text[])",[[user,other]]);}
}
main().catch((e)=>{let reason=String(e?.message||"Unknown error");for(const v of Object.values(process.env))if(v&&v.length>=12)reason=reason.split(v).join("[redacted]");console.error("Personalization check failed:",reason.slice(0,300));process.exitCode=1;});
