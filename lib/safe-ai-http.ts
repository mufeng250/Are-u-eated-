import { lookup } from "node:dns/promises";
import { BlockList,isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { AppError } from "./errors";

const blocked=new BlockList(),global6=new BlockList();
for(const [address,prefix] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["192.88.99.0",24],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]] as const)blocked.addSubnet(address,prefix,"ipv4");
global6.addSubnet("2000::",3,"ipv6");
for(const [address,prefix] of [["2001::",23],["2001:db8::",32],["2001:10::",28],["2001:20::",28],["2002::",16],["3ffe::",16],["3fff::",20]] as const)blocked.addSubnet(address,prefix,"ipv6");
export function isPublicIp(ip:string){const family=isIP(ip);return family===4?!blocked.check(ip,"ipv4"):family===6&&global6.check(ip,"ipv6")&&!blocked.check(ip,"ipv6");}
export function parseAiBase(base:string){
 let u:URL;try{u=new URL(base);}catch{throw new AppError(400,"API地址格式不正确。");}
 const host=u.hostname.toLowerCase();
 if(u.protocol!=="https:"||(u.port&&u.port!=="443")||u.username||u.password||u.search||u.hash||isIP(host.replace(/^\[|\]$/g,""))||!host.includes(".")||host.endsWith(".")||/(^|\.)(localhost|local|internal|test|invalid)$/.test(host))throw new AppError(400,"API地址须为公网HTTPS域名、默认443端口，不能包含账号、查询参数或片段。");
 return u;
}
export async function publicAiTarget(base:string,signal?:AbortSignal){
 const url=parseAiBase(base);signal?.throwIfAborted();
 const timeout=AbortSignal.timeout(5000),abort=signal?AbortSignal.any([signal,timeout]):timeout;
 let stop:()=>void=()=>{};
 try{
  const results=await Promise.race([lookup(url.hostname,{all:true,verbatim:true}),new Promise<never>((_,reject)=>{stop=()=>reject(new AppError(504,"API域名解析超时或已取消。"));abort.addEventListener("abort",stop,{once:true});if(abort.aborted)stop();})]);
  if(!results.length||results.some(r=>!isPublicIp(r.address)))throw new AppError(400,"API地址解析到了非公网地址，已拒绝连接。");
  const chosen=results.find(r=>r.family===4)||results[0];
  return {url,address:chosen.address,family:chosen.family};
 }catch(e){if(e instanceof AppError)throw e;throw new AppError(400,"API域名无法解析，请检查地址。");}
 finally{abort.removeEventListener("abort",stop);}
}
// Fresh connection and pinned DNS result: validation and actual connection cannot
// resolve different destinations. TLS still validates the original hostname.
export async function safeAiFetch(base:string,init:RequestInit):Promise<Response>{
 const target=await publicAiTarget(base,init.signal||undefined);
 return new Promise((resolve,reject)=>{
  const req=httpsRequest(target.url,{method:init.method||"POST",headers:Object.fromEntries(new Headers(init.headers)),agent:false,family:target.family,servername:target.url.hostname,
   lookup:(_host,options,callback)=>options.all?callback(null,[{address:target.address,family:target.family}]):callback(null,target.address,target.family),
   signal:init.signal||undefined},res=>{
    const chunks:Buffer[]=[];let size=0;
    res.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>2_000_000){req.destroy();reject(new AppError(502,"AI响应过大，已停止读取。"));}else chunks.push(chunk);});
    res.on("error",()=>reject(new AppError(502,"AI响应连接中断，请重试。")));
    res.on("end",()=>{const status=res.statusCode||502;if(status>=300&&status<400){reject(new AppError(400,"API地址返回重定向，请填写最终接口地址。"));return;}if(status<200||status>599){reject(new AppError(502,"API返回无效的HTTP状态。"));return;}try{resolve(new Response([204,205,304].includes(status)?null:Buffer.concat(chunks),{status,headers:{"Content-Type":String(res.headers["content-type"]||"application/json")}}));}catch{reject(new AppError(502,"API响应格式无效。"));}});
   });
  req.on("error",()=>reject(new AppError(504,"个人API连接失败、超时或已取消。")));
  req.end(typeof init.body==="string"?init.body:undefined);
 });
}
