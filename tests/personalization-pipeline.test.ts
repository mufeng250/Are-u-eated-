import { describe,it,expect,vi,beforeEach } from "vitest";
const m=vi.hoisted(()=>({enabled:false,ai:vi.fn(),menu:vi.fn(),personal:vi.fn()}));
vi.mock("../lib/db",()=>({dbConfigured:()=>true,getMenu:m.menu}));
vi.mock("../lib/ai",()=>({aiConfigured:()=>m.enabled,aiJson:m.ai}));
vi.mock("../lib/personalization",()=>({loadPersonal:m.personal}));
vi.mock("../lib/feedback",()=>({feedbackSummaries:async()=>({})}));
import { runRecommendation } from "../lib/recommendation";
import { buildProfile } from "../lib/personalization-engine";
import { recommendRequestSchema,type MenuItem } from "../lib/types";
const menu:MenuItem[]=Array.from({length:180},(_,i)=>({id:`d${i}`,name:`炒饭${i}`,price:10+i/100,canteen:"测试食堂",location:`1楼 · ${i<90?"A店":"B店"}`,category:"main",spice:null,ingredients:[],ingredients_verified:false,source_id:"test",source_label:"测试",verified_at:new Date().toISOString()}));
const request=(over:Record<string,unknown>={})=>recommendRequestSchema.parse({mode:"demo",constraints:{budget:20},...over});
beforeEach(()=>{m.enabled=false;m.ai.mockReset();m.menu.mockResolvedValue(menu);m.personal.mockImplementation(async(user:string)=>{const profile=buildProfile(menu,user?[{dishId:user==="A"?"d179":"d178",kind:"like",at:new Date().toISOString()}]:[],"demo");return{profile,status:{active:!!user,signalCount:profile.count,reason:user?"已参考历史":"通用推荐"}};});});
describe("personalization in recommendation pipeline",()=>{
 it("retains favorite before 150-item AI cutoff and passes no identity to model",async()=>{m.enabled=true;m.ai.mockResolvedValue({ids:["d179"]});const r=await runRecommendation(request(),undefined,undefined,"A");expect(r.items[0].id).toBe("d179");expect(r.items[0].personalReason).toContain("点赞");const data=JSON.parse(m.ai.mock.calls[0][1]);expect(data.candidates[0].id).toBe("d179");expect(data.candidates).toHaveLength(150);expect(data).not.toHaveProperty("userId");expect(data).not.toHaveProperty("email");});
 it("supports rules and separate users with same current constraints",async()=>{const a=await runRecommendation(request(),undefined,undefined,"A"),b=await runRecommendation(request(),undefined,undefined,"B");expect(a.items[0].id).toBe("d179");expect(b.items[0].id).toBe("d178");expect(a.personalization?.active).toBe(true);expect(a.engine).toBe("rules");});
 it("preserves favorite ranking on model timeout but rejects forged IDs",async()=>{m.enabled=true;m.ai.mockRejectedValue(new Error("timeout"));const r=await runRecommendation(request(),undefined,undefined,"A");expect(r.items[0].id).toBe("d179");expect(r.aiFallback).toBe(true);m.ai.mockResolvedValue({ids:["forged"]});await expect(runRecommendation(request(),undefined,undefined,"A")).rejects.toMatchObject({status:502});});
 it("current budget and selected shop dominate personal affinity",async()=>{const r=await runRecommendation(request({constraints:{budget:10.5,store:"A店"}}),undefined,undefined,"A");expect(r.items.every(d=>d.price!<=10.5&&d.location?.endsWith("A店"))).toBe(true);expect(r.items.some(d=>d.id==="d179")).toBe(false);});
 it("keeps named shop across refresh and allows explicit cancellation",async()=>{const r=await runRecommendation(request({message:"20元，只要B店"}),undefined,undefined,"A");expect(r.constraints.store).toBe("B店");expect(r.items.every(d=>d.location?.endsWith("B店"))).toBe(true);const refreshed=await runRecommendation(request({refresh:true,constraints:r.constraints}),undefined,undefined,"A");expect(refreshed.items.every(d=>d.location?.endsWith("B店"))).toBe(true);});
 it("does not promote negated foods or substitute different noodles for fried rice",async()=>{const r=await runRecommendation(request({message:"不要炒饭"}),undefined,undefined,"A");expect(r.items).toEqual([]);expect(r.status).toBe("empty");});
 it("explains unknown spice rather than claiming missing goods, then explicitly opts in",async()=>{
   m.menu.mockResolvedValue([
    {...menu[0],id:"m",name:"鸡肉卷（不辣）",price:8},
    {...menu[1],id:"s",name:"超值自选小吃",category:"snack",price:3},
    {...menu[2],id:"d",name:"可乐",category:"drink",category_verified:true,price:2},
    {...menu[3],id:"hot",name:"香辣鸡翅",category:"snack",price:3}
   ]);
   const input=request({recommendationType:"bundle",composition:{main:1,snack:1,drink:1,soup:0,dessert:0},constraints:{budget:20,spice:"none"}});
   const strict=await runRecommendation(input);
   expect(strict.status).toBe("empty");expect(strict.message).toContain("尚未标注辣度");expect(strict.suggestions).toContain("包含辣度待确认餐品");
   const accepted=await runRecommendation({...input,message:"包含辣度待确认餐品"});
   expect(accepted.status).toBe("ok");expect(accepted.constraints.spice).toBe("none");expect(accepted.constraints.allowUnknownSpice).toBe(true);
   for(const b of accepted.bundles||[]){expect(b.totalCents).toBeLessThanOrEqual(2000);expect(b.items.some(i=>i.dish.id==="hot")).toBe(false);expect(b.items.find(i=>i.dish.id==="s")?.dish.matches.join("")).toContain("辣度待确认");}
 });

 it("personal config overrides environment and never falls back on errors",async()=>{
   const config={base:"https://api.example.com/v1",key:"synthetic-personal-key",model:"mine",protocol:"chat" as const,personal:true};
   m.ai.mockResolvedValue({ids:["d179"]});const result=await runRecommendation(request(),undefined,undefined,"A",config);expect(result.engine).toBe("ai");expect(m.ai.mock.calls[0][4]).toBe(config);
   m.ai.mockRejectedValue(new Error("provider unavailable"));await expect(runRecommendation(request(),undefined,undefined,"A",config)).rejects.toThrow("provider unavailable");
 });

});
