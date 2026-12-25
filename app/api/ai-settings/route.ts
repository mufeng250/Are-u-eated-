import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireUser } from "@/lib/user-auth";
import { sameOrigin,rateLimit } from "@/lib/auth";
import { aiSettings,saveAiSettings,deleteAiSettings } from "@/lib/ai-settings";
import { apiError,AppError } from "@/lib/errors";
const json=(v:unknown)=>NextResponse.json(v,{headers:{"Cache-Control":"no-store"}});
function fail(e:unknown){const r=apiError(e instanceof ZodError?new AppError(400,"API配置格式有误，请检查模型、协议和密钥。"):e);r.headers.set("Cache-Control","no-store");return r;}
export async function GET(){try{const u=await requireUser();return json(await aiSettings(u.id));}catch(e){return fail(e);}}
export async function PUT(r:Request){try{
 sameOrigin(r);const u=await requireUser();rateLimit(`ai-settings:${u.id}`,15);
 if(Number(r.headers.get("content-length")||0)>8192)throw new AppError(413,"API配置内容过长。");
 const body=await r.text();if(Buffer.byteLength(body)>8192)throw new AppError(413,"API配置内容过长。");
 return json(await saveAiSettings(u.id,JSON.parse(body)));
}catch(e){return fail(e);}}
export async function DELETE(r:Request){try{sameOrigin(r);const u=await requireUser();rateLimit(`ai-settings:${u.id}`,15);await deleteAiSettings(u.id);return json({configured:false});}catch(e){return fail(e);}}
