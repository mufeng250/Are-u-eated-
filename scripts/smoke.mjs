import assert from "node:assert/strict";
const origin=process.env.TEST_URL||"http://127.0.0.1:3001";
const post=(path,data,extra={})=>fetch(origin+path,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",...extra},body:JSON.stringify(data)});
let count=0;const check=async(name,task)=>{await task();count++;console.log(`PASS ${name}`);};
await check("public homepage",async()=>{const r=await fetch(origin);assert.equal(r.status,200);const html=await r.text();assert(!/宁波财经学院|宁财|海曙校区/.test(html));});
let demo;
await check("public catalogs and no shared AI capability",async()=>{for(const mode of ["live","demo"]){const r=await fetch(origin+"/api/menu?mode="+mode),d=await r.json();assert.equal(r.status,200);assert.equal(d.mode,mode);assert.equal(d.aiConfigured,false);if(mode==="demo")demo=d;}});
await check("guest recommendation and settings require login",async()=>{assert.equal((await post("/api/recommend",{mode:"demo",constraints:{budget:20}})).status,401);assert.equal((await fetch(origin+"/api/ai-settings")).status,401);});
await check("cross-origin rejected",async()=>{assert.equal((await post("/api/recommend",{}, {Origin:"https://other.example"})).status,403);});
for(const path of ["/api/admin/imports","/api/admin/health","/api/admin/imports/template?format=xlsx","/api/admin/source/11111111-1111-4111-8111-111111111111"]){await check("private GET "+path,async()=>assert.equal((await fetch(origin+path)).status,401));}
for(const path of ["/api/admin/confirm","/api/admin/recognize","/api/admin/imports/preview"]){await check("private POST "+path,async()=>assert.equal((await post(path,{})).status,401));}
if(process.argv.includes("--ai")){
 assert(process.env.TEST_USER_COOKIE,"Set TEST_USER_COOKIE locally to an authenticated user's Cookie header with personal API configured. Never paste it into source.");
 await check("own-account AI recommendation",async()=>{const r=await post("/api/recommend",{mode:"demo",message:"",constraints:{budget:20}},{Cookie:process.env.TEST_USER_COOKIE});assert.equal(r.status,200);const d=await r.json();assert.equal(d.engine,"ai");assert.equal(d.status,"ok");assert(d.items.length);for(const item of d.items){const known=demo.items.find(x=>x.id===item.id);assert(known);assert.equal(item.price,known.price);assert(item.price<=20);}});
}
console.log(`${count} HTTP checks passed. No credentials printed.`);
