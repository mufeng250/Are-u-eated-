// Local end-to-end interaction checks. All API traffic is intercepted with fixtures.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const baseURL = process.env.TEST_URL || "http://127.0.0.1:3001";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname));
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const dish = { id: "sample", name: "测试菜品", price: 12, image_url: "/sample.png" };
const store = { id: "test", name: "测试窗口", location: "一楼", canteen: "测试食堂", items: [dish] };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function check(browser, width) {
  const phone = width < 600;
  const page = await browser.newPage({ baseURL, viewport: { width, height: 880 }, isMobile: phone, hasTouch: phone });
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
  page.setDefaultTimeout(6000);
  let signedIn = false;
  let paid = false;
  let sessionGate = Promise.resolve();
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(baseURL).origin) return route.abort();
    const path = url.pathname;
    if (path === "/sample.png") return route.fulfill({ body: png, contentType: "image/png" });
    if (!path.startsWith("/api/")) return route.continue();
    if (path === "/api/auth/session") {
      await sessionGate;
      return route.fulfill({ json: { user: signedIn ? { id: "fixture", email:"test@example.invalid" } : null } });
    }
    if (path === "/api/agent/recommend" || path === "/api/vision/find-dish") {
      await delay(1800);
      return route.fulfill({ status: 503, json: { error: "测试失败" } });
    }
    if (path.startsWith("/api/dishes/")) {
      return route.fulfill({ json: {
        dish:{...dish, ingredients:[], verified_at:"2026-01-01", canteen:store.canteen, location:store.location},
        feedbackSummary:{available:true, likes:0, dislikes:0, topTags:[]}, tags:[], mine:{reaction:0,tags:[]}
      }});
    }
    if (path.startsWith("/api/orders/")) {
      if (route.request().method() === "POST") paid = true;
      return route.fulfill({ json: { order: { id:"fixture", mode:"live", storeName:store.name, items:[],
        fulfillment:"pickup", status:paid?"paid_demo":"pending", subtotalCents:1200, deliveryCents:0, totalCents:1200 } } });
    }
    return route.fulfill({ json: { items: [], personalization:{reason:"测试"}, stores: [store], store, configured:true, canteens: [] } });
  });
  const at = selector => page.locator(selector);
  const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "page overflow " + page.url());
  const home = async () => {
    let release;
    sessionGate = new Promise(resolve => { release = resolve; });
    await page.goto("/", { waitUntil:"domcontentloaded", timeout:30000 });
    await at("#agent-message:visible").first().waitFor();
    try { await at(".composer-wait .bowl-loader:visible").first().waitFor(); }
    finally { release(); }
    await page.waitForFunction(() => !document.querySelector(".composer-wait") && document.querySelectorAll("#agent-message").length === 1, null, {timeout:8000});
    if (signedIn) await at(".agent-ready").waitFor();
  };
  await home();
  const input = at("#agent-message");
  const chips = at(".agent-examples button");
  assert.equal(await chips.count(),0);
  const before = await input.boundingBox();
  if (phone) await input.tap(); else await input.click();
  await chips.first().waitFor();
  await delay(430);
  assert.equal(await chips.count(),3);
  assert.equal((await input.boundingBox()).y, before.y);
  await noOverflow();
  if (process.env.MOTION_SHOTS) await page.screenshot({path:".next/home-" + width + ".png"});
  if (!phone) {
    await page.keyboard.press("Tab");
    assert.ok(await chips.first().evaluate(el => el === document.activeElement));
    await page.keyboard.press("Escape");
    assert.equal(await chips.count(),0);
    await input.click();
  }
  const example = await chips.first().textContent();
  if (phone) await chips.first().tap(); else await chips.first().click();
  assert.equal(await input.inputValue(),example);
  assert.equal(await chips.count(),0);
  await at(".agent-home-submit").click();
  await at(".email-dialog").waitFor();
  await page.keyboard.press("Escape");
  await at(".email-dialog").waitFor({state:"hidden"});
  assert.ok(await at(".agent-home-submit").evaluate(el=>el===document.activeElement));
  await at(".mode-button").click();
  await input.click();
  assert.ok((await chips.first().boundingBox()).y >= (await at(".demo-notice").boundingBox()).y + (await at(".demo-notice").boundingBox()).height);
  await at(".mode-button").click();
  await at(".agent-type-switch button").first().click();
  await at(".agent-composition").waitFor({state:"hidden"});
  await input.click();
  assert.notEqual(await chips.first().textContent(),example);
  await at(".agent-type-switch button").last().click();
  await at(".agent-composition").waitFor();
  assert.equal(await at(".photo-toggle").getAttribute("aria-expanded"),"false");
  await at(".photo-toggle").click();
  await at(".vision-file").setInputFiles({ name:"test.png", mimeType:"image/png", buffer:png });
  await at(".vision-preview-card").waitFor();
  await at(".photo-toggle").click();
  await at(".photo-toggle").click();
  await at(".vision-preview-card").waitFor();
  await noOverflow();
  console.log(width, "examples, login, mode, image and layout OK");
  signedIn = true;
  await home();
  await input.click();
  await input.fill("20元以内");
  assert.equal(await input.inputValue(),"20元以内");
  await at(".agent-home-submit").click();
  await at(".workflow-heading .bowl-loader").waitFor();
  await at(".agent-reset").click();
  await at(".workflow-heading .bowl-loader").waitFor({state:"hidden"});
  await at(".vision-search").evaluate((el, bytes) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([new Uint8Array(bytes)], "drag.png", {type:"image/png"}));
    el.dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer}));
  }, Array.from(png));
  await at(".vision-run").click();
  await at(".vision-progress .bowl-loader").waitFor();
  if (process.env.MOTION_SHOTS && width === 390) await at(".vision-search").screenshot({path:".next/home-photo.png"});
  await at(".vision-stop").click();
  await at(".vision-progress").waitFor({state:"hidden"});
  console.log(width,"AI and photo progress + cancel OK");
  await page.goto("/stores/test?mode=live",{timeout:30000});
  await at(".menu-image img").evaluate(img=>img.decode());
  await page.evaluate(()=> {
    window.flights=0;
    new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{
      if(node.className==="meal-flight") window.flights++;
    }))).observe(document.body,{childList:true});
  });
  await at(".quantity-plus").click();
  assert.equal(await page.evaluate(()=>window.flights),1);
  await at(".cart-launcher").click();
  await at(".cart-line").waitFor();
  await noOverflow();
  await page.keyboard.press("Escape");
  await page.emulateMedia({reducedMotion:"reduce"});
  await at(".quantity-plus").click();
  assert.equal(await page.evaluate(()=>window.flights),1);
  await home();
  assert.equal(await at(".hero-spark").evaluate(e=>getComputedStyle(e).animationName),"none");
  assert.match(await at(".cart-launcher").innerText(),/2/);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("/orders/fixture",{timeout:30000});
  await at(".order-actions .primary-button").click();
  assert.equal(await at(".paid-check").count(),0);
  await at(".payment-dialog .primary-button").click();
  await at(".paid-check").waitFor();
  await page.reload();
  await at(".order-state.paid_demo").waitFor();
  assert.equal(await at(".paid-check").count(),0);
  if (width !== 320) {
    signedIn = false;
    for (const [url,selector] of [
      ["/browse", ".store-card"],
      ["/dishes/sample?mode=live", ".dish-hero"],
      ["/map", ".meal-map"],
      ["/classic?tab=favorites", ".collection-header"],
      ["/classic?tab=history", ".collection-header"],
    ]) {
      await page.goto(url, {timeout:30000});
      await at(selector).first().waitFor();
      await noOverflow();
    }
    console.log(width, "browse, dish, map, favorites and history OK");
  }
  assert.deepEqual(errors,[]);
  console.log(width,"cart, reduced motion and payment OK");
  await page.close();
}
(async()=>{
  const browser=await chromium.launch(process.env.TEST_BROWSER ? {executablePath:process.env.TEST_BROWSER} : {channel:"msedge"});
  try { for(const width of [390,1440,320]) await check(browser,width); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
