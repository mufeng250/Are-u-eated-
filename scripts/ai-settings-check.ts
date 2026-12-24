import { loadEnvConfig } from "@next/env";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { pgSql } from "../lib/cloudbase-pg";
import { aiSettings,saveAiSettings,requirePersonalAi,deleteAiSettings,checkPersonalAi } from "../lib/ai-settings";
loadEnvConfig(process.cwd());
async function main(){
 const users=[`byok-check-${randomUUID()}`,`byok-check-${randomUUID()}`],key=`synthetic-diagnostic-${randomUUID()}`;let count=0;
 const ok=(text:string)=>{count++;console.log(`PASS ${text}`);};
 const input={provider:"deepseek",base:"https://api.deepseek.com",model:"diagnostic-placeholder",protocol:"chat",key};
 try{
  await saveAiSettings(users[0],input);const metadata=await aiSettings(users[0]);assert(metadata.configured);assert(!JSON.stringify(metadata).includes(key));ok("safe metadata and cross-device reread");
  const rows=await pgSql("select secret from public.user_ai_settings where user_id=$1",[users[0]]);assert(!rows[0].secret.includes(key));ok("encrypted at rest");
  assert.equal((await aiSettings(users[1])).configured,false);await saveAiSettings(users[1],{...input,key:key+"-other"});const configs=await Promise.all(users.map(requirePersonalAi));assert.notEqual(configs[0].key,configs[1].key);ok("account and concurrent config isolation");
  await saveAiSettings(users[0],{...input,key:undefined,model:"updated-placeholder"});assert.equal((await requirePersonalAi(users[0])).key,key);await assert.rejects(()=>saveAiSettings(users[0],{...input,key:undefined,provider:"botcf",base:"https://botcf.com/v1"}));ok("key retention and destination-change reentry");
  await deleteAiSettings(users[0]);await assert.rejects(()=>requirePersonalAi(users[0]));assert((await aiSettings(users[1])).configured);ok("private deletion and missing-key gate");
  const permissions=await pgSql("select has_table_privilege('anon','public.user_ai_settings','SELECT') as a,has_table_privilege('authenticated','public.user_ai_settings','UPDATE') as b");assert.equal(permissions[0].a,false);assert.equal(permissions[0].b,false);ok("restricted database grants");
  if(process.argv.includes("--ai")){
   assert(process.env.AI_API_KEY&&process.env.AI_TEXT_MODEL,"Existing server diagnostic config required");
   // Explicit diagnostic only: never seed or migrate a real user's account.
   await saveAiSettings(users[0],{provider:"custom",base:process.env.AI_BASE_URL,model:process.env.AI_TEXT_MODEL,protocol:process.env.AI_TEXT_PROTOCOL||"chat",key:process.env.AI_API_KEY});
   const result=await checkPersonalAi(users[0]);assert(result.ok);assert((await aiSettings(users[0])).testedAt);ok("real structured call through DNS-pinned personal transport");
  }
  console.log(`${count} BYOK checks passed. Only temporary diagnostic accounts used; finally removes all diagnostic settings.`);
 }finally{await pgSql("delete from public.user_ai_settings where user_id=any($1::text[])",[users]);}
}
main().catch(()=>{console.error("BYOK check failed; check configuration, migration, provider capability or network. No keys printed.");process.exitCode=1;});
