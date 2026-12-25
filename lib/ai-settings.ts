import { randomUUID } from "node:crypto";
import { pgSql } from "./cloudbase-pg";
import { encryptUserData,decryptUserData } from "./user-auth";
import { AppError } from "./errors";
import { personalAiInput,aiProviders,type PersonalAiInput,type AiSettingsView } from "./ai-settings-types";
import { publicAiTarget } from "./safe-ai-http";
import { testPersonalAi,type AiConfig } from "./ai";
type Saved=PersonalAiInput&{key:string};
const purpose=(user:string)=>`personal-ai:${user}`;
async function row(user:string){return (await pgSql("select secret,revision,tested_at from public.user_ai_settings where user_id=$1",[user]))[0];}
function decrypt(user:string,secret:string){try{return personalAiInput.extend({key:personalAiInput.shape.key.unwrap()}).parse(decryptUserData<Saved>(secret,purpose(user)));}catch{throw new AppError(428,"个人API配置无法解密，请打开“我的API”重新填写。");}}
export async function aiSettings(user:string):Promise<AiSettingsView>{const r=await row(user);if(!r)return {configured:false};try{const s=decrypt(user,r.secret);return {configured:true,provider:s.provider,base:s.base,model:s.model,protocol:s.protocol,testedAt:r.tested_at||null};}catch{return {configured:false,error:"原配置无法读取，请重新填写并保存。"};}}
export async function saveAiSettings(user:string,value:unknown){
 const input=personalAiInput.parse(value),previous=await row(user);
 const base=(input.provider==="custom"?input.base:aiProviders[input.provider].base).replace(/\/+$/,"");
 if(input.provider!=="custom"&&input.base.replace(/\/+$/,"")!==base)throw new AppError(400,"预设平台的接口地址不能修改，请选择自定义接口。");
 let key=input.key;
 if(!key){if(!previous)throw new AppError(400,"首次配置需要填写API密钥。");const old=decrypt(user,previous.secret);if(old.provider!==input.provider||old.base!==base)throw new AppError(400,"更换平台或地址需要重新填写密钥。");key=old.key;}
 if(base.includes(key)||input.model.includes(key))throw new AppError(400,"密钥只能填写在密钥框，不能放入地址或模型名称。");
 await publicAiTarget(base);
 const secret=encryptUserData({...input,base,key},purpose(user));
 await pgSql("insert into public.user_ai_settings(user_id,secret,revision) values($1,$2,$3::uuid) on conflict(user_id) do update set secret=excluded.secret,revision=excluded.revision,updated_at=now(),tested_at=null",[user,secret,randomUUID()]);
 return aiSettings(user);
}
export async function deleteAiSettings(user:string){await pgSql("delete from public.user_ai_settings where user_id=$1",[user]);}
export async function requirePersonalAi(user:string):Promise<AiConfig>{const r=await row(user);if(!r)throw new AppError(428,"请先在账号菜单的“我的API”中配置自己的接口。");const s=decrypt(user,r.secret);return {base:s.base,key:s.key,model:s.model,protocol:s.protocol,personal:true};}
export async function checkPersonalAi(user:string,signal?:AbortSignal){
 const r=await row(user);if(!r)throw new AppError(428,"请先保存个人API配置。");const s=decrypt(user,r.secret);
 const result=await testPersonalAi({...s,personal:true},signal);
 const updated=await pgSql("update public.user_ai_settings set tested_at=now() where user_id=$1 and revision=$2::uuid returning tested_at",[user,r.revision]);
 if(!updated.length)throw new AppError(409,"测试期间配置已被修改或删除，请重新测试当前配置。");
 return {ok:true,protocol:result.protocol,testedAt:updated[0].tested_at};
}
