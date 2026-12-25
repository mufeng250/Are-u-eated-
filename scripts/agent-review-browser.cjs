require("tsx/cjs");
const assert=require("node:assert/strict");
const {chromium}=require("playwright-core");
const {sampleMenu}=require("../lib/sample-menu");
const {buildEvidenceCards}=require("../lib/knowledge/cards");
const {runMealAgent}=require("../lib/agent/loop");
const {defaultConstraints}=require("../lib/types");
const {defaultComposition}=require("../lib/meal-types");
const {spawn}=require('node:child_process');
(async()=>{
const base="http://127.0.0.1:3038";
const mode="demo";
const outcome=await runMealAgent({mode,menu:sampleMenu,cards:buildEvidenceCards(sampleMenu,{mode}),constraints:{...defaultConstraints,budget:20},message:"20元",recommendationType:"bundle",composition:defaultComposition,model:async(_,u)=>({action:"final_plans",planIds:[JSON.parse(u).planCandidates[0].id]})});
assert.equal(outcome.ok,true);
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port","3038"],{windowsHide:true,stdio:"inherit"});
let browser;
try {
for(let i=0;i<25;i++){try {if((await fetch(base)).ok)break;}catch{}await new Promise(r=>setTimeout(r,250))}
const data=await (await fetch(base+'/api/menu?mode=demo')).json();
assert.equal(data.items.length,120);
assert.equal((await (await fetch(base+'/api/menu?mode=demo&meta=1')).json()).items,undefined);
browser=await chromium.launch({channel:'chrome',headless:true});
for(const width of [1366,390]){
const c=await browser.newContext({viewport:{width,height:844}});
const p=await c.newPage();
p.setDefaultTimeout(6000);
const errors=[]; p.on("pageerror",e=>errors.push(e.message));
const respond=json=>r=>r.fulfill({json});
await c.route('**/api/auth/session',respond({user:{id:"test-viewer",email:"test@example.test"}}));
await c.route('**/api/ai-settings',respond({configured:true}));
await c.route('**/api/personalization/events',respond({ok:true}));
await c.route('**/api/dishes/*/feedback?*',respond({mine:{reaction:0,tags:[]}}));
let attempts=0;
await c.route('**/api/agent/recommend',async r=>{
  attempts++;
  if(attempts===1) await new Promise(resolve=>setTimeout(resolve,1100));
  await r.fulfill({contentType:"text/event-stream",body:"event: result\ndata: "+JSON.stringify(outcome.result)+"\n\n"}).catch(()=>{});
});
await p.goto(base);
await p.waitForSelector(".mode-button:not([disabled])");
await p.locator(".mode-button").click();
await p.locator(".demo-notice").waitFor();
await p.locator("#agent-message").fill("20元");
await p.locator(".agent-home-submit").click();
await p.locator(".agent-reset").click();
await p.locator(".agent-home-submit").click();
await p.locator(".agent-plan-card").waitFor();
await p.waitForTimeout(1200);
assert.equal(await p.locator(".agent-error").count(),0);
assert.equal(await p.locator(".agent-plan-card").count(),1);
assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
await p.locator(".agent-plan-line-title a").first().click();
await p.waitForURL("**/dishes/**");
await p.getByText("返回这一餐",{exact:true}).click();
await p.locator(".agent-plan-card").waitFor();
assert.equal(await p.locator("#agent-message").inputValue(),"20元");
assert.equal(await p.locator(".demo-notice").count(),1);
const changed={...data,items:data.items.map(i=>({...i,location:'新窗口'}))};
await c.route("**/api/menu?mode=demo",respond(changed));
await p.locator(".agent-plan-add").click();
await p.locator(".agent-plan-notice.error").waitFor();
const count=()=>p.evaluate(()=>JSON.parse(localStorage.getItem("campus-bites:cart:v1")||"[]").length);
assert.equal(await count(),0);
await c.unroute("**/api/menu?mode=demo");
await p.locator(".agent-plan-add").click();
await p.locator(".agent-plan-notice.ok").waitFor();
assert.equal(await count(),2);
assert.deepEqual(errors,[]);
console.log("PASS",width,"cancel/retry, detail return, cart revalidation and add, layout");
await c.close();
}
}finally{if(browser)await browser.close();server.kill()}
})().catch(e=>{console.error(e);process.exitCode=1});
