// Tests UI against captured real responses; --ai makes one ranking request.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const base=process.env.TEST_URL||'http://127.0.0.1:3001';
async function main(){
 assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
 assert(process.env.TEST_USER_COOKIE,"Set TEST_USER_COOKIE locally for a signed-in account with its own API configured; never store it in source.");
 const input={mode:'demo',message:'',recommendationType:'bundle',composition:{main:1,snack:1,drink:1,soup:0,dessert:0},constraints:{budget:30,spice:'none'}};
 const call=async body=>{const r=await fetch(base+'/api/recommend',{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:process.env.TEST_USER_COOKIE},body:JSON.stringify(body)});assert(r.ok);return r.json();};
 const strict=await call(input);assert.equal(strict.status,'empty');assert(strict.message.includes('尚未标注辣度'));assert(strict.suggestions.includes('包含辣度待确认餐品'));
 assert(process.argv.includes('--ai'),'Use --ai to permit one real ranking request for the recovery result.');
 const accepted=await call({...input,message:'包含辣度待确认餐品'});assert.equal(accepted.status,'ok');assert.equal(accepted.constraints.allowUnknownSpice,true);assert(accepted.bundles.length>0);
 assert(accepted.bundles.every(b=>b.totalCents<=3000&&b.items.every(i=>!i.dish.spice||i.dish.spice==='none')));
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});await page.context().addCookies([{name:"campus_user",value:process.env.TEST_USER_COOKIE.replace(/^campus_user=/,""),url:base}]);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/recommend',async r=>{const data=r.request().postDataJSON();assert.equal(data.constraints.spice,'none');await r.fulfill({json:data.message==='包含辣度待确认餐品'?accepted:strict});});
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'体验示例',exact:true}).click();await page.getByRole('button',{name:/套餐推荐/}).click();await page.getByRole('button',{name:'增加配菜／小吃',exact:true}).click();
  await page.getByRole('combobox',{name:'每餐预算',exact:true}).click();await page.getByRole('option',{name:'30元以内',exact:true}).click();await page.getByRole('combobox',{name:'口味',exact:true}).click();await page.getByRole('option',{name:'不辣',exact:true}).click();
  await page.getByRole('button',{name:'帮我决定',exact:true}).click();await page.getByRole('button',{name:'包含辣度待确认餐品',exact:true}).waitFor();
  assert.equal(await page.getByRole('checkbox',{name:'包含辣度待确认餐品（取餐前向窗口询问）',exact:true}).isChecked(),false);
  await page.getByRole('button',{name:'包含辣度待确认餐品',exact:true}).click();await page.locator('.bundle-card').first().waitFor();assert(await page.getByRole('checkbox',{name:'包含辣度待确认餐品（取餐前向窗口询问）',exact:true}).isChecked());assert(await page.locator('.spice-pending').count()>0);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
  console.log(`PASS real strict response, explicit recovery (${accepted.engine}), budget and known-spice validation, mobile dropdown, recovery button, consent checkbox, pending labels and no horizontal overflow. UI replays captured responses; no repeated model calls.`);
 }finally{await browser?.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
