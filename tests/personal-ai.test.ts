import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
const m=vi.hoisted(()=>({fetch:vi.fn()}));
vi.mock("../lib/safe-ai-http",()=>({safeAiFetch:m.fetch}));
import { aiJson,testPersonalAi,type AiConfig } from "../lib/ai";
import { AppError } from "../lib/errors";
const config:AiConfig={base:"https://api.example.com/v1",key:"synthetic-personal-A",model:"model-a",protocol:"chat",personal:true};
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json"}});
beforeEach(()=>{m.fetch.mockReset();vi.stubGlobal("fetch",vi.fn());vi.stubEnv("AI_API_KEY","shared-never-used");vi.stubEnv("AI_DIAGNOSTICS","1");});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});
describe("per-request personal model transport",()=>{
 it("sends key only in the protected transport header, not prompt or public fetch",async()=>{m.fetch.mockResolvedValue(json({choices:[{message:{content:'{"ok":true}'}}]}));const log=vi.spyOn(console,"log");expect(await aiJson("JSON","request",undefined,undefined,config)).toEqual({ok:true});const [url,init]=m.fetch.mock.calls[0];expect(url).toBe(config.base+"/chat/completions");expect(init.headers.Authorization).toBe("Bearer "+config.key);expect(init.body).not.toContain(config.key);expect(global.fetch).not.toHaveBeenCalled();expect(log).not.toHaveBeenCalled();});
 it("keeps concurrent account credentials and returned contents separate",async()=>{m.fetch.mockImplementation(async(_url,init)=>json({choices:[{message:{content:JSON.stringify({account:init.headers.Authorization.endsWith("-A")?"A":"B"})}}]}));const [a,b]=await Promise.all([aiJson("JSON","test",undefined,undefined,config),aiJson("JSON","test",undefined,undefined,{...config,key:"synthetic-personal-B"})]);expect(a).toEqual({account:"A"});expect(b).toEqual({account:"B"});});
 it("supports auto protocol negotiation with at most two calls",async()=>{m.fetch.mockResolvedValueOnce(json({},404)).mockResolvedValueOnce(new Response('data: '+JSON.stringify({type:"response.completed",response:{output_text:'{"ok":true}'}})+'\n\n',{headers:{"content-type":"text/event-stream"}}));expect((await testPersonalAi({...config,protocol:"auto"})).protocol).toBe("responses");expect(m.fetch).toHaveBeenCalledTimes(2);});
 it("does not expose provider error contents or retry an invalid key",async()=>{m.fetch.mockResolvedValue(json({error:config.key},401));await expect(testPersonalAi({...config,protocol:"auto"})).rejects.toMatchObject({status:401,message:"个人API鉴权失败，请检查密钥和平台。"});expect(m.fetch).toHaveBeenCalledTimes(1);});
 it("reports quota and permission errors without switching providers",async()=>{for(const status of [402,403,429]){m.fetch.mockResolvedValue(json({error:config.key},status));await expect(testPersonalAi(config)).rejects.toMatchObject({status});}expect(m.fetch).toHaveBeenCalledTimes(3);expect(global.fetch).not.toHaveBeenCalled();});
 it("preserves cancellation and protected-address validation failures",async()=>{m.fetch.mockRejectedValue(new AppError(400,"地址已拒绝"));await expect(testPersonalAi(config)).rejects.toMatchObject({status:400});const controller=new AbortController();m.fetch.mockImplementation(async()=>{controller.abort();throw new AppError(504,"中止");});await expect(testPersonalAi(config,controller.signal)).rejects.toMatchObject({name:"AbortError"});});
 it("requires actual structured test content",async()=>{m.fetch.mockResolvedValue(json({choices:[{message:{content:'{"ok":false}'}}]}));await expect(testPersonalAi(config)).rejects.toMatchObject({status:502});});
});
