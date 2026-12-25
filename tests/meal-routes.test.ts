import { describe,it,expect,vi,beforeEach,afterEach } from "vitest";
const mocks=vi.hoisted(()=>({user:vi.fn(),list:vi.fn(),save:vi.fn(),remove:vi.fn(),configured:false,menu:vi.fn(),ai:vi.fn(),enabled:false}));
vi.mock("../lib/user-auth",()=>({requireUser:mocks.user,currentUser:async()=>null}));
vi.mock("../lib/ai-settings",()=>({requirePersonalAi:async()=>({base:"https://api.example.com",key:"fixture-test-key",model:"fixture",protocol:"chat",personal:true})}));
vi.mock("../lib/meal-presets",()=>({listMealPresets:mocks.list,saveMealPreset:mocks.save,deleteMealPreset:mocks.remove}));
vi.mock("../lib/db",()=>({dbConfigured:()=>mocks.configured,getMenu:mocks.menu}));
vi.mock("../lib/ai",()=>({aiConfigured:()=>mocks.enabled,aiJson:mocks.ai}));
vi.mock("../lib/feedback",()=>({feedbackSummaries:async()=>({})}));
import { GET as presets,POST as save } from "../app/api/meal-presets/route";
import { PATCH as update,DELETE as remove } from "../app/api/meal-presets/[id]/route";
import { POST as recommend } from "../app/api/recommend/route";
import { readRecommendation } from "../lib/recommend-stream";
import { AppError } from "../lib/errors";
import { defaultConstraints } from "../lib/types";
import { defaultComposition } from "../lib/meal-types";
const id="10000000-0000-4000-8000-000000000001",context={params:Promise.resolve({id})};
const req=(body:unknown={},stream=false,origin="https://food.test")=>new Request("https://food.test/api/recommend",{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",Accept:stream?"text/event-stream":"application/json","x-forwarded-for":crypto.randomUUID()},body:JSON.stringify(body)});
beforeEach(()=>{vi.stubEnv("SITE_URL","https://food.test");for(const f of [mocks.user,mocks.list,mocks.save,mocks.remove,mocks.menu,mocks.ai])f.mockReset();mocks.user.mockResolvedValue({id:"verified-user"});mocks.ai.mockImplementation(async(_s,user)=>{const d=JSON.parse(user);return {ids:d.candidates?.slice(0,3).map((c:{id:string})=>c.id)||[]};});mocks.enabled=false;mocks.configured=false;});
afterEach(()=>vi.unstubAllEnvs());
describe("私人套餐预设接口",()=>{
  it("游客不能读写预设",async()=>{
    mocks.user.mockRejectedValue(new AppError(401,"请登录"));
    expect((await presets()).status).toBe(401);expect((await save(req())).status).toBe(401);expect((await update(req(),context)).status).toBe(401);expect((await remove(req(),context)).status).toBe(401);expect(mocks.save).not.toHaveBeenCalled();
  });
  it("所有操作使用服务端身份且禁止缓存",async()=>{
    mocks.list.mockResolvedValue([]);mocks.save.mockResolvedValue({id});
    expect((await presets()).headers.get("cache-control")).toBe("no-store");
    await save(req({name:"午饭",composition:defaultComposition}));await update(req({name:"午饭",composition:defaultComposition}),context);await remove(req(),context);
    expect(mocks.list).toHaveBeenCalledWith("verified-user");expect(mocks.save).toHaveBeenCalledWith("verified-user",{name:"午饭",composition:defaultComposition});expect(mocks.save).toHaveBeenCalledWith("verified-user",{name:"午饭",composition:defaultComposition},id);expect(mocks.remove).toHaveBeenCalledWith("verified-user",id);
  });
  it("跨站和非法预设ID拒绝",async()=>{
    expect((await save(req({},false,"https://evil.test"))).status).toBe(403);
    expect((await remove(req(),{params:Promise.resolve({id:"bad"})})).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();expect(mocks.remove).not.toHaveBeenCalled();
  });
});
describe("套餐与真实进度事件",()=>{
  const input=()=>({mode:"demo",message:"",constraints:{...defaultConstraints,budget:20},recommendationType:"bundle",composition:defaultComposition,fulfillment:"delivery"});
  it("套餐JSON向后兼容，SSE完整返回实际阶段和同结构结果",async()=>{
    const json=await(await recommend(req(input()))).json();expect(json.status).toBe("ok");expect(json.bundles).toHaveLength(3);expect(json.engine).toBe("ai");expect(json.items).toEqual([]);
    const progress=vi.fn(),stream=await recommend(req(input(),true));
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    const streamed=await readRecommendation(stream,progress,new AbortController().signal);expect(streamed.bundles).toEqual(json.bundles);
    expect(progress.mock.calls.map(c=>c[0].stage).filter((s,i,a)=>i===0||s!==a[i-1])).toEqual(["understanding","filtering","composing","validating","complete"]);expect(progress.mock.calls[0][0].engine).toBe("rules");expect(progress.mock.calls.at(-1)![0].engine).toBe("ai");
  });
  it("整餐不足时提供明确的主食备选，不偷偷减少数量",async()=>{
    const body=await(await recommend(req({...input(),constraints:{...defaultConstraints,budget:4}}))).json();
    expect(body.status).toBe("empty");expect(body.bundles).toEqual([]);expect(body.mainOnlyBundles.length).toBeGreaterThan(0);expect(body.composition).toEqual(defaultComposition);expect(body.message).toContain("没有包含");
    expect(body.mainOnlyBundles.every((p:{items:{dish:{category:string};quantity:number}[]})=>p.items.every(i=>i.dish.category==="main")&&p.items.reduce((sum,i)=>sum+i.quantity,0)===1)).toBe(true);
  });
  it("无主食模板缺类时不生成主食备选；过敏限制保持",async()=>{
    const noMain=await(await recommend(req({...input(),composition:{main:0,snack:0,drink:0,soup:6,dessert:0},constraints:{...defaultConstraints,budget:1}}))).json();expect(noMain.mainOnlyBundles).toBeUndefined();
    const allergy=await(await recommend(req({...input(),constraints:{...defaultConstraints,budget:50,allergies:["花生"]}}))).json();expect(allergy.status).toBe("empty");expect(allergy.mainOnlyBundles).toHaveLength(0);
  });
  it("AI选择非法套餐不会伪装成功，错误流带失败阶段",async()=>{
    mocks.enabled=true;mocks.ai.mockResolvedValue({ids:["invented"]});
    const response=await recommend(req(input(),true));
    await expect(readRecommendation(response,()=>{},new AbortController().signal)).rejects.toMatchObject({stage:"composing",message:"AI 返回了候选以外的套餐，请重试。"});
  });
  it("取消流会中止传给上游的信号，且没有最终成功结果",async()=>{
    mocks.enabled=true;let upstream:AbortSignal|undefined;
    mocks.ai.mockImplementation((_a,_b,_image,signal:AbortSignal)=>new Promise((_resolve,reject)=>{upstream=signal;signal.addEventListener("abort",()=>reject(signal.reason),{once:true});}));
    const response=await recommend(req(input(),true)),reader=response.body!.getReader();await reader.read();await vi.waitFor(()=>expect(upstream).toBeDefined());await reader.cancel();expect(upstream?.aborted).toBe(true);
  });
  it("无预算追问，不执行套餐AI排序",async()=>{
    mocks.enabled=true;const data=await(await recommend(req({...input(),constraints:defaultConstraints}))).json();expect(data.status).toBe("clarify");expect(mocks.ai).not.toHaveBeenCalled();
    const progress=vi.fn();await readRecommendation(await recommend(req({...input(),constraints:defaultConstraints},true)),progress,new AbortController().signal);
    expect(progress.mock.calls.at(-1)![0].completedStages).toEqual(["understanding"]);
  });
});
