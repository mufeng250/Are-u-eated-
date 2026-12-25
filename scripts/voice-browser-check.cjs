const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { chromium } = require("playwright-core");

const base = "http://127.0.0.1:3039";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3039"], { windowsHide: true });

async function main() {
  let browser;
  try {
    let response;
    for (let i = 0; i < 60; i++) {
      try {
        response = await fetch(base);
        if (response.ok) break;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(response?.status, 200);
    assert.match(response.headers.get("permissions-policy"), /microphone=\(self\)/);
    browser = await chromium.launch({ channel: "chrome", headless: true });
    for (const { path, width, selector } of [
      { path: "/", width: 1366, selector: "#agent-message" },
      { path: "/", width: 390, selector: "#agent-message" },
      { path: "/classic", width: 390, selector: "#meal-request" },
    ]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      await context.addInitScript(() => {
        class MockRecognition {
          start() {
            window.recognitionForTest = this;
            setTimeout(() => this.onstart?.(), 10);
          }
          stop() { setTimeout(() => this.onend?.(), 10); }
          abort() { this.aborted = true; }
        }
        window.SpeechRecognition = MockRecognition;
        window.webkitSpeechRecognition = MockRecognition;
        window.emitSpeech = (segments) => {
          const results = segments.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } }));
          window.recognitionForTest.onresult?.({ results });
        };
      });
      await context.route("**/api/auth/session", r => r.fulfill({ json: { user: { id: "voice-test-user", email: "test@example.test" } } }));
      await context.route("**/api/ai-settings", r => r.fulfill({ json: { configured: true } }));
      await context.route("**/api/menu?**", r => r.fulfill({ json: { items: [], canteens: [], dbConfigured: true } }));
      await context.route("**/api/personalized", r => r.fulfill({ json: { items: [], personalization: { active: false } } }));
      let sent = [];
      for (const endpoint of ["agent/recommend", "recommend"]) {
        await context.route("**/api/" + endpoint, r => {
          sent.push(r.request().postDataJSON().message);
          return r.fulfill({ contentType: "text/event-stream", body: 'event: error\ndata: {"message":"测试完成"}\n\n' });
        });
      }
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(base + path);
      const input = page.locator(selector);
      await input.fill("预算20元");
      const mic = page.locator(".voice-button");
      await mic.click();
      await page.getByText("正在聆听，说完点击麦克风按钮结束").waitFor();
      assert.equal(await page.locator(".composer .submit-button").isDisabled(), true);
      assert.equal(await page.evaluate(() => window.recognitionForTest.lang), "zh-CN");
      await page.evaluate(() => window.emitSpeech([["不", false]]));
      await page.waitForFunction(s => document.querySelector(s).value === "预算20元 不", selector);
      await page.evaluate(() => window.emitSpeech([["不辣，", true], ["想喝奶茶", false]]));
      await page.waitForFunction(s => document.querySelector(s).value === "预算20元 不辣，想喝奶茶", selector);
      await page.evaluate(() => window.emitSpeech([["不辣，", true], ["想喝奶茶", true]]));
      await mic.click();
      await page.getByRole("button", { name: "语音输入", exact: true }).waitFor();
      assert.equal(await input.inputValue(), "预算20元 不辣，想喝奶茶");
      assert.equal(await input.getAttribute("readonly"), null);
      assert.equal(sent.length, 0);
      await mic.click();
      await page.getByText("正在聆听，说完点击麦克风按钮结束").waitFor();
      await page.evaluate(() => window.recognitionForTest.onerror({ error: "not-allowed" }));
      await page.getByText(/麦克风权限未开启/).waitFor();
      assert.equal(await input.inputValue(), "预算20元 不辣，想喝奶茶");
      await mic.click();
      await page.getByText("正在聆听，说完点击麦克风按钮结束").waitFor();
      await page.evaluate(() => window.emitSpeech([["再加一份主食", true]]));
      await mic.click();
      await page.getByRole("button", { name: "语音输入", exact: true }).waitFor();
      assert.equal(await input.inputValue(), "预算20元 不辣，想喝奶茶 再加一份主食");
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.locator(".composer .submit-button").click();
      await page.waitForTimeout(250);
      assert.equal(sent.length, 1);
      assert.equal(sent[0], "预算20元 不辣，想喝奶茶 再加一份主食");
      assert.deepEqual(errors, []);
      await context.close();
      console.log("PASS", path, width, "voice, editing, error, stop, submit, layout");
    }
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(window, "SpeechRecognition", { value: undefined });
      Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined });
    });
    await context.route("**/api/auth/session", r => r.fulfill({ json: { user: null } }));
    await context.route("**/api/menu?**", r => r.fulfill({ json: { items: [], canteens: [], dbConfigured: true } }));
    await context.route("**/api/personalized", r => r.fulfill({ json: { items: [], personalization: { active: false } } }));
    const page = await context.newPage();
    await page.goto(base);
    await page.locator(".voice-button").click();
    await page.getByText(/当前浏览器不支持语音识别/).waitFor();
    await page.locator("#agent-message").fill("米饭");
    assert.equal(await page.locator("#agent-message").inputValue(), "米饭");
    console.log("PASS unsupported browser and typing");
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
