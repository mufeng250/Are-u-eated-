// Isolated UI fixture test. Real encrypted storage and HTTPS transport are checked separately.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const base=process.env.TEST_URL||'http://127.0.0.1:3001';
async function main(){
 assert(['localhost','127.0.0.1'].includes(new URL(base).hostname));
 const catalog=await(await fetch(base+'/api/menu?mode=live')).json(),dish=catalog.items.find(d=>d.price!==null&&d.price<=20&&!d.is_option);assert(dish);
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});
  let viewer=null,testFails=false,recommendCalls=0;const records=new Map();
  const view=()=>{const row=records.get(viewer?.id);if(!row)return {configured:false};const {key,...metadata}=row;return {configured:true,...metadata};};
  await context.route('**/api/auth/session',r=>r.fulfill({json:{user:viewer}}));
  await context.route('**/api/ai-settings',r=>{
   if(!viewer)return r.fulfill({status:401,json:{error:'请登录'}});
   const method=r.request().method();if(method==='DELETE'){records.delete(viewer.id);return r.fulfill({json:{configured:false}});}
   if(method==='PUT'){const input=r.request().postDataJSON();if(!input.base.startsWith('https://')||input.base.includes('127.0.0.1'))return r.fulfill({status:400,json:{error:'API地址须为公网HTTPS域名。'}});records.set(viewer.id,{...input,key:input.key||records.get(viewer.id)?.key,testedAt:null});}
   return r.fulfill({json:view()});
  });
  await context.route('**/api/ai-settings/test',r=>{if(testFails)return r.fulfill({status:429,json:{error:'个人API限流或额度不足，请稍后重试。'}});records.get(viewer.id).testedAt=new Date().toISOString();return r.fulfill({json:{ok:true,protocol:'chat',testedAt:records.get(viewer.id).testedAt}});});
  await context.route('**/api/meal-presets**',r=>r.fulfill({json:{presets:[]}}));
  await context.route('**/api/personalization/settings',r=>r.fulfill({json:{enabled:true}}));
  await context.route('**/api/recommend',r=>{
   recommendCalls++;const input=r.request().postDataJSON();assert(!JSON.stringify(input).includes('synthetic-browser-key'));
   const result={status:'ok',mode:input.mode,engine:'ai',message:'UI fixture: own configured model',items:[{...dish,reason:'测试夹具',matches:['真实菜单来源']}],constraints:{...input.constraints,budget:20},seenIds:[dish.id],suggestions:[],recommendationType:'single'};
   const body=['understanding','filtering','composing','validating','complete'].map(stage=>'event: progress\ndata: '+JSON.stringify({stage,label:stage,engine:'ai'})+'\n\n').join('')+'event: result\ndata: '+JSON.stringify(result)+'\n\n';return r.fulfill({contentType:'text/event-stream',body});
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base,{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'登录并配置自己的 API →',exact:true}).waitFor();
  assert(!/宁波财经学院|宁财|海曙校区/.test(await page.title()));assert(!/宁波财经学院|宁财|海曙校区/.test(await page.locator('body').innerText()));
  await page.waitForFunction(()=>document.querySelector('.submit-button')?.disabled===false);await page.locator('textarea').fill('预算20元，想吃米饭');await page.getByRole('button',{name:'帮我决定',exact:true}).click();await page.locator('.email-dialog').waitFor();assert.equal(recommendCalls,0);await page.locator('.email-dialog .icon-button').click();
  viewer={id:'api-fixture-A',email:'a***@example.invalid'};await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'配置我的 API，启用 AI 推荐 →',exact:true}).waitFor();
  await page.getByRole('button',{name:'帮我决定',exact:true}).click();await page.getByRole('dialog',{name:'我的 API',exact:true}).waitFor();assert.equal(recommendCalls,0);assert.equal(await page.locator('.cart-launcher').count(),0);
  await page.getByLabel('模型名称',{exact:true}).fill('fixture-model-a');await page.getByLabel('API 密钥',{exact:true}).fill('synthetic-browser-key-A');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByText('配置已加密保存，尚未进行连接测试。',{exact:true}).waitFor();assert.equal(await page.getByLabel('API 密钥',{exact:true}).inputValue(),'');assert(!(await page.locator('body').innerText()).includes('synthetic-browser-key-A'));
  testFails=true;await page.getByRole('button',{name:'测试已保存配置',exact:true}).click();await page.getByText('个人API限流或额度不足，请稍后重试。',{exact:true}).waitFor();testFails=false;await page.getByRole('button',{name:'测试已保存配置',exact:true}).click();await page.getByText('连接测试通过（chat），已校验结构化输出。',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭API设置',exact:true}).click();
  assert.equal(await page.locator('textarea').inputValue(),'预算20元，想吃米饭');await page.getByRole('button',{name:'帮我决定',exact:true}).click();await page.getByText('UI fixture: own configured model',{exact:true}).waitFor();assert.equal(recommendCalls,1);
  viewer={id:'api-fixture-B',email:'b***@example.invalid'};await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'配置我的 API，启用 AI 推荐 →',exact:true}).waitFor();await page.getByRole('button',{name:'配置我的 API，启用 AI 推荐 →',exact:true}).click();await page.getByLabel('模型名称',{exact:true}).waitFor();assert.equal(await page.getByLabel('模型名称',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('API 密钥',{exact:true}).inputValue(),'');
  await page.getByLabel('平台',{exact:true}).selectOption('custom');await page.getByLabel('接口地址',{exact:true}).fill('http://127.0.0.1/v1');await page.getByLabel('模型名称',{exact:true}).fill('fixture-model-b');await page.getByLabel('API 密钥',{exact:true}).fill('synthetic-browser-key-B');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByText('API地址须为公网HTTPS域名。',{exact:true}).waitFor();assert(!records.has(viewer.id));
  await page.getByLabel('接口地址',{exact:true}).fill('https://api.example.com/v1');await page.getByLabel('API 密钥',{exact:true}).fill('synthetic-browser-key-B');await page.getByRole('button',{name:'保存配置',exact:true}).click();await page.getByText('配置已加密保存，尚未进行连接测试。',{exact:true}).waitFor();assert.equal(records.get('api-fixture-A').model,'fixture-model-a');
  await fs.mkdir('artifacts',{recursive:true});await page.screenshot({path:path.resolve('artifacts/api-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:844});await page.waitForTimeout(150);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.resolve('artifacts/api-mobile.png'),fullPage:true});await page.getByRole('button',{name:'关闭API设置',exact:true}).click();
  await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.querySelector('.account-trigger')?.textContent?.includes('b***'));await page.getByRole('button',{name:'帮我决定',exact:true}).waitFor();
  // Reopen via account menu on desktop; metadata is persisted in the fixture service, never localStorage.
  await page.setViewportSize({width:1440,height:1000});await page.locator('.account-trigger').click();await page.getByRole('button',{name:'我的 API',exact:true}).click();await page.getByLabel('模型名称',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('.api-settings-dialog input[maxlength="100"]')?.value==='fixture-model-b');assert.equal(await page.getByLabel('API 密钥',{exact:true}).inputValue(),'');
  page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'删除配置',exact:true}).click();await page.getByText('个人API配置已删除。',{exact:true}).waitFor();assert(records.has('api-fixture-A'));assert(!records.has('api-fixture-B'));assert.deepEqual(errors,[]);
  const storage=await page.evaluate(()=>JSON.stringify({...localStorage}));assert(!storage.includes('synthetic-browser-key'));
  console.log('PASS school-brand cleanup, guest login gate, account setup gate, input preservation, save/test/error/delete, key clearing, account isolation, refresh persistence, hidden cart and 390px layout. Identity/API responses use explicit UI fixtures.');
 }finally{await browser?.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
