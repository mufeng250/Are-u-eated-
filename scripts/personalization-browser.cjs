// Isolated UI tests: explicit identity/personal-score fixtures, actual public menu/dish APIs.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const base=process.env.TEST_URL||'http://127.0.0.1:3001';
async function main(){
 assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
 const response=await fetch(base+'/api/menu?mode=live');assert(response.ok);
 const menu=(await response.json()).items.filter(d=>d.price!==null&&!d.is_option),chosen=menu.slice(0,6);assert(chosen.length===6);
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});
  let viewer=null,enabled=true;const events=[];
  await context.route('**/api/auth/session',r=>r.fulfill({json:{user:viewer}}));
    await context.route('**/api/ai-settings',r=>r.fulfill({json:{configured:true,provider:'custom',base:'https://api.example.com/v1',model:'ui-fixture',protocol:'chat',testedAt:null}}));
  await context.route('**/api/personalized',async r=>{const owner=viewer?.id;await r.fulfill({json:{items:chosen.map(d=>({...d,personalReason:owner?'你最近浏览过这道菜 '+owner:'换个选择，看看这道菜'})),personalization:{active:!!owner&&enabled,signalCount:owner?3:0,reason:!enabled?'个性化推荐已关闭':owner?'已参考你的历史行为 '+owner:'先逛逛，推荐会逐渐更懂你'}}});});
  await context.route('**/api/personalization/events',r=>{events.push(r.request().postDataJSON());return r.fulfill({json:{recorded:true}});});
  await context.route('**/api/personalization/settings',r=>{const method=r.request().method();if(method==='PATCH')enabled=r.request().postDataJSON().enabled;return r.fulfill({json:method==='DELETE'?{reset:true}:{enabled}});});
  await context.route('**/api/dishes/*/feedback*',r=>r.fulfill({json:{mine:{reaction:0,tags:[]}}}));
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.personal-card').first().waitFor();assert.equal(await page.locator('.personal-card').count(),6);
  await page.locator('.personal-cover').first().click();await page.waitForURL(/\/dishes\//);await page.locator('.detail-kicker').first().waitFor();assert.equal(events.length,0);
  viewer={id:'fixture-A',email:'a***@example.invalid'};
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.getByText('已参考你的历史行为 fixture-A',{exact:false}).waitFor();
  await page.getByRole('button',{name:'外卖',exact:true}).click();await page.locator('.personal-cover').first().click();await page.waitForURL(/\/dishes\//);await page.locator('.detail-kicker').first().waitFor();
  await page.waitForTimeout(500);assert(events.some(e=>e.kind==='view'));assert(events.every(e=>!('userId'in e)));
  await page.goto(base+'/?restore=1',{waitUntil:'domcontentloaded'});await page.locator('.personal-card').first().waitFor();assert.equal(await page.getByRole('button',{name:'外卖',exact:true}).getAttribute('aria-pressed'),'true');
  await page.locator('.personal-card-copy>a:last-child').first().click();await page.waitForURL(/\/stores\//);await page.getByRole('button',{name:'加入购物车',exact:true}).first().waitFor();await page.getByRole('button',{name:'加入购物车',exact:true}).first().click();await page.waitForTimeout(300);assert(events.some(e=>e.kind==='cart'));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.locator('.personal-card').first().waitFor();await page.locator('.account-trigger').click();await page.locator('.personal-controls button').first().click();await page.getByText('个性化推荐已关闭',{exact:false}).first().waitFor();
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'重置推荐记录',exact:true}).click();await page.locator('.personal-controls [role=status]').filter({hasText:'已重置，从现在重新了解你的喜好'}).waitFor();await page.locator('.account-trigger').click();
  enabled=true;viewer={id:'fixture-B',email:'b***@example.invalid'};await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('已参考你的历史行为 fixture-B',{exact:false}).waitFor();assert(!(await page.locator('.personal-picks').innerText()).includes('fixture-A'));
  await fs.mkdir('artifacts',{recursive:true});await page.screenshot({path:path.resolve('artifacts/personal-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.resolve('artifacts/personal-mobile.png'),fullPage:true});assert.deepEqual(errors,[]);
  console.log('PASS guest no tracking, logged view/cart signals, detail return fulfillment, toggle/reset, account switch, desktop and 390px mobile. Identity and personalized scores are UI fixtures, not real login evidence.');
 }finally{await browser?.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
