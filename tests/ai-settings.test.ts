import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
const m=vi.hoisted(()=>({rows:new Map<string,any>(),sql:vi.fn(),target:vi.fn(),test:vi.fn()}));
vi.mock("../lib/cloudbase-pg",()=>({pgSql:m.sql,pgBase:()=>""}));
vi.mock("../lib/safe-ai-http",()=>({publicAiTarget:m.target}));
vi.mock("../lib/ai",()=>({testPersonalAi:m.test}));
import { aiSettings,saveAiSettings,requirePersonalAi,deleteAiSettings,checkPersonalAi } from "../lib/ai-settings";
const a={provider:"custom",base:"https://api.example.com/v1",model:"model-a",protocol:"chat",key:"synthetic-test-key-A"};
beforeEach(()=>{
 vi.stubEnv("SESSION_SECRET","session-secret-for-unit-tests-only-123456789");m.rows.clear();m.target.mockReset().mockResolvedValue({});m.test.mockReset().mockResolvedValue({protocol:"chat"});
 m.sql.mockReset().mockImplementation(async(sql:string,p:any[])=>{
  if(sql.startsWith("select"))return m.rows.has(p[0])?[{...m.rows.get(p[0])}]:[];
  if(sql.startsWith("insert")){m.rows.set(p[0],{secret:p[1],revision:p[2],tested_at:null});return [];}
  if(sql.startsWith("delete")){m.rows.delete(p[0]);return [];}
  if(sql.startsWith("update")){const row=m.rows.get(p[0]);if(row?.revision===p[1]){row.tested_at="2026-11-17T00:00:00Z";return [{tested_at:row.tested_at}];}return [];}
  throw Error("unexpected test query");
 });
});
afterEach(()=>vi.unstubAllEnvs());
describe("account-owned encrypted API settings",()=>{
 it("stores ciphertext and returns only safe metadata",async()=>{const view=await saveAiSettings("A",a);expect(view.configured).toBe(true);expect(view).not.toHaveProperty("key");expect(JSON.stringify(view)).not.toContain(a.key);expect(m.rows.get("A").secret).not.toContain(a.key);expect((await requirePersonalAi("A")).key).toBe(a.key);expect(m.target).toHaveBeenCalledWith(a.base);});
 it("keeps users independent, never reads shared server credentials",async()=>{vi.stubEnv("AI_API_KEY","shared-key-never-used");await saveAiSettings("A",a);await saveAiSettings("B",{...a,key:"synthetic-test-key-B"});const [one,two]=await Promise.all([requirePersonalAi("A"),requirePersonalAi("B")]);expect(one.key).toBe(a.key);expect(two.key).toBe("synthetic-test-key-B");expect(one.personal&&two.personal).toBe(true);await deleteAiSettings("A");expect((await aiSettings("B")).configured).toBe(true);await expect(requirePersonalAi("A")).rejects.toMatchObject({status:428});});
 it("binds encrypted data to account and rejects copied ciphertext",async()=>{await saveAiSettings("A",a);m.rows.set("B",{...m.rows.get("A")});expect((await aiSettings("B")).configured).toBe(false);await expect(requirePersonalAi("B")).rejects.toMatchObject({status:428});});
 it("allows key retention for model changes but requires reentry for new destinations",async()=>{await saveAiSettings("A",a);await saveAiSettings("A",{...a,key:undefined,model:"model-b"});expect((await requirePersonalAi("A")).key).toBe(a.key);await expect(saveAiSettings("A",{...a,key:undefined,base:"https://other.example.com/v1"})).rejects.toMatchObject({status:400});expect((await requirePersonalAi("A")).base).toBe(a.base);});
 it("rejects altered preset addresses and keys in metadata",async()=>{await expect(saveAiSettings("A",{...a,provider:"deepseek"})).rejects.toMatchObject({status:400});await expect(saveAiSettings("A",{...a,base:a.base+"/"+a.key})).rejects.toMatchObject({status:400});expect(m.rows.size).toBe(0);});
 it("does not overwrite a valid setting on failed address validation",async()=>{await saveAiSettings("A",a);const old=m.rows.get("A").secret;m.target.mockRejectedValue(new Error("blocked"));await expect(saveAiSettings("A",{...a,key:"synthetic-new-key"})).rejects.toThrow();expect(m.rows.get("A").secret).toBe(old);});
 it("distinguishes save from an actual successful test",async()=>{await saveAiSettings("A",a);expect((await aiSettings("A")).testedAt).toBeNull();await checkPersonalAi("A");expect((await aiSettings("A")).testedAt).toBeTruthy();expect(m.test.mock.calls[0][0].key).toBe(a.key);await saveAiSettings("A",{...a,model:"updated"});expect((await aiSettings("A")).testedAt).toBeNull();});
 it("does not apply a late test result to a new or deleted revision",async()=>{await saveAiSettings("A",a);let complete:(x:any)=>void=()=>{};m.test.mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));const pending=checkPersonalAi("A");await vi.waitFor(()=>expect(m.test).toHaveBeenCalled());await saveAiSettings("A",{...a,model:"changed"});complete({protocol:"chat"});await expect(pending).rejects.toMatchObject({status:409});expect((await aiSettings("A")).testedAt).toBeNull();});
 it("requires reconfiguration after encryption secret rotation",async()=>{await saveAiSettings("A",a);vi.stubEnv("SESSION_SECRET","a-different-session-secret-for-testing-123456789");await expect(requirePersonalAi("A")).rejects.toMatchObject({status:428});await saveAiSettings("A",a);expect((await aiSettings("A")).configured).toBe(true);});
});
