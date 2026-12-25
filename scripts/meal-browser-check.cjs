// Isolated browser UI checks. Auth and AI responses below are explicit fixtures;
// actual CloudBase / AI checks live separately in meals-check.ts.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const base = process.env.TEST_URL || 'http://localhost:3000';
async function main() {
  const url = new URL(base);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname),'UI tests only target an explicit local preview');
  const menu = (await (await fetch(base+'/api/menu?mode=demo')).json()).items;
  const choices = {
    main: menu.find(i=>i.category==='main' && i.name.includes('饭')),
    snack: menu.find(i=>i.category==='snack'),
    drink: menu.find(i=>i.name==='珍珠奶茶'),
    soup: menu.find(i=>i.category==='soup'),
    dessert: menu.find(i=>i.category==='dessert'),
  };
  let browser;
  try {
    browser = await chromium.launch({channel:'chrome',headless:true});
    const context = await browser.newContext({viewport:{width:1440,height:1000}});
    let viewer={id:'browser-fixture-user',email:'ui***@example.invalid'};
    const presetsByUser=new Map();
    await context.route('**/api/auth/session',route=>route.fulfill({json:{user:viewer}}));
    await context.route('**/api/ai-settings',r=>r.fulfill({json:{configured:true,provider:'custom',base:'https://api.example.com/v1',model:'ui-fixture',protocol:'chat',testedAt:null}}));
    await context.route('**/api/meal-presets**',async route=>{
      const request=route.request(),method=request.method(),parts=new URL(request.url()).pathname.split('/'),id=parts[3];
      const rows=presetsByUser.get(viewer.id)||[];let result;
      if(method==='GET')result={presets:rows};
      else if(method==='DELETE'){presetsByUser.set(viewer.id,rows.filter(p=>p.id!==id));result={ok:true};}
      else {const body=request.postDataJSON();const preset={...body,id:id||'10000000-0000-4000-8000-000000000001',updatedAt:new Date().toISOString()};presetsByUser.set(viewer.id,[preset,...rows.filter(p=>p.id!==preset.id)]);result={preset};}
      await route.fulfill({json:result});
    });
    let delayNext=false;
    await context.route('**/api/recommend',async route=>{
      const input=route.request().postDataJSON();
      if(delayNext){delayNext=false;await new Promise(resolve=>setTimeout(resolve,2000));}
      const items=Object.entries(input.composition).filter(([,q])=>q).map(([category,quantity])=>({dish:{...choices[category],reason:'来自已确认示例菜单。',matches:['测试菜单来源']},quantity}));
      const bundle={id:'a'.repeat(64),items,totalCents:items.reduce((n,i)=>n+Math.round(i.dish.price*100)*i.quantity,0),storeCount:new Set(items.map(i=>i.dish.location)).size,reason:'按组成搭配，商品合计不含配送费。',matches:[]};
      const result={status:'ok',mode:input.mode,engine:'rules',message:'浏览器测试：按规则搭配，未调用AI。',items:[],constraints:input.constraints,seenIds:[],suggestions:[],recommendationType:'bundle',composition:input.composition,bundles:[bundle],seenBundleIds:[bundle.id]};
      const body=['understanding','filtering','composing','validating','complete'].map(stage=>'event: progress\ndata: '+JSON.stringify({stage,label:stage,engine:'rules'})+'\n\n').join('')+'event: result\ndata: '+JSON.stringify(result)+'\n\n';
      await route.fulfill({contentType:'text/event-stream',body}).catch(()=>{});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base,{waitUntil:'networkidle',timeout:30000});
    await page.getByRole('button',{name:'体验示例',exact:true}).last().click();
    await page.getByRole('button',{name:'套餐推荐',exact:true}).click();
    await page.locator('.composition-panel').waitFor();
    await page.getByRole('button',{name:'增加主食',exact:true}).click();
    await page.getByRole('textbox',{name:'套餐预设名称'}).fill('测试午餐');
    await page.getByRole('button',{name:'另存预设',exact:true}).click();
    await page.getByText('预设已保存到账号，可跨设备读取。').waitFor();
    assert.equal(presetsByUser.get(viewer.id)[0].composition.main,2);
    await page.getByRole('combobox',{name:'每餐预算',exact:true}).click();
    await page.getByRole('option',{name:'50元以内',exact:true}).click();
    await page.getByRole('button',{name:'帮我决定',exact:true}).click();
    await page.locator('.bundle-card').waitFor({timeout:10000});
    assert.equal(await page.locator('.bundle-dish').count(),2);
    await page.getByRole('button',{name:'整套加入',exact:true}).click();
    await page.getByText(/已加入3份商品/).waitFor();
    const cart=await page.evaluate(()=>JSON.parse(localStorage.getItem('campus-bites:cart:v1')));
    assert.equal(cart.reduce((n,i)=>n+i.quantity,0),3);
    await page.locator('.bundle-dish a').first().click();
    await page.waitForURL(/\/dishes\//);
    await page.goto(base+'/?restore=1',{waitUntil:'networkidle'});
    await page.locator('.bundle-card').waitFor();
    assert.ok((await page.locator('.composition-summary').innerText()).includes('主食×2'));
    await fs.mkdir(path.resolve('artifacts'),{recursive:true});
    await page.screenshot({path:path.resolve('artifacts/meal-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(350);
    await page.screenshot({path:path.resolve('artifacts/meal-mobile.png'),fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'Mobile page must not overflow horizontally');
    await page.getByRole('button',{name:/购物车/}).last().click();
    await page.getByRole('dialog',{name:'演示购物车'}).waitFor();
    assert.equal(await page.locator('.cart-group').count(),2);
    await page.getByRole('button',{name:'关闭购物车',exact:true}).last().click();
    await page.getByRole('combobox',{name:'我的预设'}).click();
    await page.getByRole('option',{name:'测试午餐',exact:true}).click();
    await page.getByRole('button',{name:'增加饮品',exact:true}).click();
    await page.getByRole('button',{name:'保存修改',exact:true}).click();
    await page.getByText('预设已保存到账号，可跨设备读取。').waitFor();
    assert.equal(presetsByUser.get(viewer.id)[0].composition.drink,2);
    delayNext=true;
    await page.getByRole('button',{name:'帮我决定',exact:true}).click();
    await page.getByRole('button',{name:'取消本次',exact:true}).click();
    await page.getByText('本次推荐已取消').waitFor();
    await page.waitForTimeout(2300);
    assert.equal(await page.locator('.bundle-card').count(),1);
    viewer={id:'second-browser-fixture',email:'other***@example.invalid'};
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(()=>document.querySelector('.preset-name')?.value==='');
    assert.ok(!(await page.getByRole('combobox',{name:'我的预设'}).innerText()).includes('测试午餐'));
    assert.deepEqual(errors,[]);
    console.log('Isolated browser UI checks passed: desktop / 390px mobile, preset create/update, restore, atomic cross-store cart, cancel/late result, account switch.');
    console.log('Screenshots: artifacts/meal-desktop.png and artifacts/meal-mobile.png. Auth/AI fixtures are not real login or model tests.');
    await context.close();
  } finally { if(browser)await browser.close(); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
