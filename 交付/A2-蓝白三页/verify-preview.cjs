const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.ZHIYU_PLAYWRIGHT
  || "playwright");

const origin = process.argv[2] || "http://127.0.0.1:4192";
const screenshots = path.join(__dirname, "qa-output");
const widths = [390, 320, 375, 414, 768, 1280];
const report = { viewport: [], contrast: [], flows: [], browser: {} };
const changed = (page, suffix) => page.waitForResponse(r => r.url().endsWith(suffix) && r.request().method() === "POST");
const feedback = page => page.locator("#feedback");
const note = page => page.locator("#note");
const step = page => page.locator("#step");
const choices = page => page.locator("input[name=status]");
const submit = page => page.getByRole("button", { name: "提交反馈" });
const error = page => page.locator("#feedback-error");
const metrics = async page => (await page.locator(".metric dd").allTextContents()).map(Number);
const flags = { locale: "zh-CN", reducedMotion: "reduce", viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 };

async function getJSON(response) {
  assert.equal(response.ok(), true, "HTTP " + response.status());
  return response.json();
}

async function focusAndCheck(page, selector) {
  const target = page.locator(selector);
  for (let jump = 0; jump < 18; jump++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate(el => el === document.activeElement)) break;
  }
  assert.equal(await target.evaluate(el => el.matches(":focus-visible")), true, selector);
}

async function measure(page, pairs) {
  const checks = await page.evaluate(tasks => {
    function luminance(rgb) {
      const channels = rgb.match(/[\d.]+/g).map(Number);
      if (channels.length !== 3) throw Error("Expected opaque RGB: " + rgb);
      return channels.reduce((sum, channel, index) => {
        const v = channel / 255;
        return sum + [0.2126, 0.7152, 0.0722][index] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      }, 0);
    }
    const style = selector => getComputedStyle(document.querySelector(selector));
    return tasks.map(([name, target, background, property = "color", threshold = 4.5]) => {
      const foreground = style(target)[property];
      const behind = background.startsWith("rgb(") ? background : style(background).backgroundColor;
      const [dark, light] = [luminance(foreground), luminance(behind)].sort((a, b) => a - b);
      return { name, foreground, behind, ratio: Math.round(100 * (light + .05) / (dark + .05)) / 100, threshold };
    });
  }, pairs);
  for (const check of checks) assert.ok(check.ratio >= check.threshold, JSON.stringify(check));
  report.contrast.push(...checks);
}

async function verifyStatusColor(page, selector, stripe) {
  const actual = await page.locator(selector).evaluate(el => {
    const { backgroundColor, color, borderInlineStartColor, borderInlineStartWidth } = getComputedStyle(el);
    return { backgroundColor, color, borderInlineStartColor, borderInlineStartWidth };
  });
  assert.deepEqual(actual, {
    backgroundColor: "rgb(238, 244, 252)", color: "rgb(28, 48, 70)",
    borderInlineStartColor: stripe, borderInlineStartWidth: "3px",
  }, selector);
}

async function verifyFont(page, name) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "h1" });
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  assert.ok(fonts.some(font => font.glyphCount > 0));
  report.browser[name + "Fonts"] = fonts.filter(font => font.glyphCount > 0).map(font => font.familyName);
  await cdp.detach();
}

async function layout(page, width, name, selector) {
  const state = await page.evaluate(sel => {
    const rect = el => {
      const box = el.getBoundingClientRect();
      return { top: Math.round(box.top), bottom: Math.round(box.bottom), width: Math.round(box.width), height: Math.round(box.height) };
    };
    return {
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      heading: rect(document.querySelector("h1")),
      control: rect(document.querySelector(sel)),
    };
  }, selector);
  assert.equal(state.width, width);
  assert.equal(state.scrollWidth, width, name + " overflows at " + width);
  assert.equal(await page.locator("h1").count(), 1);
  assert.ok(state.control.bottom <= (width === 1280 ? 900 : 844), JSON.stringify({ name, ...state }));
  assert.ok(state.control.height >= 44, JSON.stringify({ name, ...state }));
  report.viewport.push({ view: name, ...state });
}

async function visualChecks(browser) {
  const context = await browser.newContext(flags);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    await page.goto(origin + "/preview/dashboard");
    await page.locator(".feedback-entry").last().waitFor();
    await layout(page, width, "开发者看板", "#version");
    assert.equal(await page.locator(".demo-label").innerText(), "演示数据\n来自本地合成试用记录");
    if (width === 390) {
      assert.deepEqual(await metrics(page), [2, 2, 1, 2]);
      assert.deepEqual(await page.locator(".feedback-entry .state").allTextContents(), ["卡住了", "自报做完"]);
      assert.deepEqual(await page.locator(".feedback-entry blockquote").allTextContents(), [
        "【演示】找到候选后，还需要回原稿再次核对上下文。", "【演示】在示例访谈稿第 3 行找到了支持结论的原话。",
      ]);
      await verifyStatusColor(page, ".state.blocked", "rgb(165, 104, 34)");
      await verifyStatusColor(page, ".state.done", "rgb(40, 94, 153)");
      const firstFilter = page.locator("#version option").nth(1);
      assert.equal(await page.locator("#version").inputValue(), await firstFilter.getAttribute("value"));
      await page.screenshot({ path: path.join(screenshots, "03-开发者看板.png") });
      await verifyFont(page, "dashboard");
      await focusAndCheck(page, "#version");
      await measure(page, [
        ["计数标签", ".metric dt", ".metrics"], ["计数", ".metric dd", ".metrics"],
        ["反馈原文", ".feedback-entry blockquote", ".feedback-entry"],
        ["卡住标记", ".state.blocked", ".state.blocked"], ["做完标记", ".state.done", ".state.done"],
        ["筛选器边线", "#version", ".stats-card", "borderTopColor", 3],
        ["筛选器焦点", "#version", ".stats-card", "outlineColor", 3],
      ]);
    }
    await page.goto(origin + "/preview");
    await page.locator("#open-tool").waitFor();
    await layout(page, width, "试用首屏", "#open-tool");
    assert.equal(await page.locator("h1").innerText(), "让问题遇见\n合适的工具");
    assert.equal(await page.locator(".excerpt mark").textContent(), "原文位置");
    assert.match(await page.locator(".trial-guide").innerText(), /内置的示例访谈稿和结论[\s\S]+完成标准/);
    if (width === 390) {
      await page.screenshot({ path: path.join(screenshots, "01-试用首屏.png") });
      await verifyFont(page, "reader");
      await focusAndCheck(page, "#open-tool");
      await measure(page, [
        ["蓝色标题", ".hero h1 span+span", "rgb(240, 245, 252)"],
        ["问题来源", ".scene-source", ".scene-source"], ["匹配理由", ".reason p+p", ".invitation"],
        ["高亮摘录", ".excerpt mark", ".excerpt mark"], ["主按钮", "#open-tool", "#open-tool"],
        ["次按钮", ".actions .secondary", ".actions .secondary"],
        ["主按钮焦点", "#open-tool", "rgb(242, 246, 252)", "outlineColor", 3],
      ]);
    }

    await page.getByRole("link", { name: "已试用，填写反馈" }).first().click();
    await feedback(page).waitFor();
    await choices(page).nth(1).check();
    await step(page).fill("核对候选原话");
    await layout(page, width, "返回反馈", ".form-submit");
    if (width === 390) {
      await page.evaluate(() => document.activeElement.blur());
      await page.screenshot({ path: path.join(screenshots, "02-返回反馈.png") });
      await verifyFont(page, "feedback");
      await page.locator("#note").focus();
      await page.keyboard.press("Shift+Tab");
      assert.equal(await step(page).evaluate(el => el.matches(":focus-visible")), true);
      await measure(page, [
        ["选中文案", ".choice:has(:checked)", ".choice:has(:checked)"],
        ["选中轮廓", ".choice:has(:checked)", ".choice:has(:checked)", "borderTopColor", 3],
        ["输入文本", "#step", "#step"], ["输入边界", "#note", "#feedback", "borderTopColor", 3],
        ["输入焦点", "#step", "#feedback", "outlineColor", 3],
        ["反馈按钮", ".form-submit", ".form-submit"],
      ]);
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
  return context;
}

async function openTool(page, returnFromTool) {
  const popup = page.waitForEvent("popup");
  const event = changed(page, "/open");
  await page.locator("#open-tool").click();
  const tool = await popup;
  assert.equal((await event).status(), 200);
  await tool.getByRole("heading", { name: "拾句 · 访谈证据摘录" }).waitFor();
  await tool.getByRole("button", { name: "查找候选原话" }).click();
  await tool.locator("#quotes li").filter({ hasText: "第 3 行" }).waitFor();
  if (returnFromTool) {
    await tool.getByRole("link", { name: "返回试用卡填写反馈" }).click();
    await feedback(tool).waitFor();
    return tool;
  }
  await tool.close();
  await page.getByRole("link", { name: "已试用，填写反馈" }).first().click();
  return page;
}

async function delayedValidation(page, message, selector) {
  await submit(page).click();
  assert.equal(await error(page).isVisible(), true);
  assert.equal(await error(page).innerText(), message);
  assert.equal(await page.locator(selector).getAttribute("aria-invalid"), "true");
  assert.equal(await page.locator(selector).evaluate(el => el === document.activeElement), true);
}

async function exerciseFlows(browser, context) {
  const errors = [];
  context.on("page", tab => tab.on("pageerror", e => errors.push(e.message)));
  const page = await context.newPage();
  await page.goto(origin + "/preview");
  const readerURL = page.url();
  const duplicate = await context.newPage();
  await duplicate.goto(readerURL + "?view=feedback");
  await feedback(duplicate).waitFor();

  const blocked = await openTool(page, false);
  await feedback(blocked).waitFor();
  let invalidRequests = 0;
  const countInvalid = req => { if (req.url().endsWith("/feedback") && req.method() === "POST") invalidRequests++; };
  blocked.on("request", countInvalid);
  await delayedValidation(blocked, "请选择「做完了」或「卡住了」。", 'input[value=done]');
  await choices(blocked).nth(1).check();
  await delayedValidation(blocked, "请填写卡住的步骤。", "#step");
  await step(blocked).fill("核对第 3 行");
  await note(blocked).fill("   ");
  await delayedValidation(blocked, "请填写本次的具体反馈。", "#note");
  assert.equal(invalidRequests, 0);
  blocked.off("request", countInvalid);

  const blockedNote = "【自动验收】已找到候选，卡在核对第 3 行上下文。";
  await note(blocked).fill(blockedNote);
  const pattern = "**/api/cards/*/feedback";
  let attempted;
  const disconnect = async route => {
    attempted = route.request().postDataJSON();
    await route.abort("connectionfailed");
  };
  await blocked.route(pattern, disconnect, { times: 1 });
  const failed = blocked.waitForEvent("requestfailed", { predicate: req => req.url().endsWith("/feedback") });
  await submit(blocked).click();
  await failed;
  await error(blocked).waitFor();
  assert.equal(await error(blocked).innerText(), "连接暂不可用，请稍后重试。");
  await measure(blocked, [["失败提示", "#feedback-error", "#feedback-error"]]);
  await verifyStatusColor(blocked, "#feedback-error", "rgb(166, 56, 53)");
  await blocked.screenshot({ path: path.join(screenshots, "05-反馈错误提示.png") });
  assert.equal(await note(blocked).inputValue(), blockedNote);
  assert.equal(await step(blocked).inputValue(), "核对第 3 行");
  assert.equal(await choices(blocked).nth(1).isChecked(), true);
  assert.equal(await submit(blocked).isEnabled(), true);
  await blocked.reload();
  await feedback(blocked).waitFor();
  assert.equal(await note(blocked).inputValue(), blockedNote);
  assert.equal(await step(blocked).inputValue(), "核对第 3 行");
  assert.equal(await choices(blocked).nth(1).isChecked(), true);

  const success = changed(blocked, "/feedback");
  await submit(blocked).click();
  const accepted = await success;
  const acceptedPayload = accepted.request().postDataJSON();
  assert.deepEqual(acceptedPayload, attempted);
  assert.equal((await getJSON(accepted)).receipt.status, "blocked");
  await blocked.getByText("反馈已收到 · 卡住了").waitFor();
  await measure(blocked, [["成功回执", ".receipt", ".receipt"]]);
  await verifyStatusColor(blocked, ".receipt", "rgb(40, 94, 153)");
  await blocked.reload();
  await blocked.getByText("反馈已收到 · 卡住了").waitFor();
  assert.equal(await blocked.locator("#feedback").count(), 0);

  const replay = await getJSON(await context.request.post(accepted.url(), { data: acceptedPayload }));
  assert.deepEqual(replay.receipt, { submissionId: acceptedPayload.submissionId, status: "blocked" });

  await choices(duplicate).nth(0).check();
  await note(duplicate).fill("【自动验收】不应产生第二条反馈。");
  const refused = changed(duplicate, "/feedback");
  await submit(duplicate).click();
  assert.equal((await refused).status(), 409);
  await error(duplicate).waitFor();
  assert.match(await error(duplicate).innerText(), /已提交过反馈/);
  assert.equal(await note(duplicate).inputValue(), "【自动验收】不应产生第二条反馈。");

  await page.goto(origin + "/preview/dashboard");
  await page.getByText(blockedNote, { exact: true }).waitFor();
  assert.deepEqual(await metrics(page), [3, 3, 1, 3]);
  const [, project] = new URL(page.url()).hash.split("/");
  assert.match(project, /^[\w-]+$/);
  const apiPath = origin + "/api/projects/" + project;
  const detail = await getJSON(await context.request.get(apiPath));
  const current = detail.cards[0];
  const next = await getJSON(await context.request.post(apiPath + "/publish", { data: {
    runId: current.runId, candidateId: current.candidateId, title: current.title,
    material: current.material, steps: current.steps, criterion: current.criterion, question: current.question + "（第二版）",
  } }));
  assert.equal(next.version, 2);
  assert.notEqual(next.slug, current.slug);

  const doneContext = await browser.newContext(flags);
  doneContext.on("page", tab => tab.on("pageerror", e => errors.push(e.message)));
  const nextPage = await doneContext.newPage();
  await nextPage.goto(origin + "/t/" + next.slug);
  const done = await openTool(nextPage, true);
  await choices(done).nth(0).check();
  assert.equal(await step(done).isVisible(), false);
  const doneNote = "【自动验收】做完了，找到的证据在原稿第 3 行。";
  await note(done).fill(doneNote);
  const doneCommit = changed(done, "/feedback");
  await submit(done).click();
  const doneResponse = await doneCommit;
  assert.equal(doneResponse.request().postDataJSON().step, "");
  assert.equal((await getJSON(doneResponse)).receipt.status, "done");
  await done.getByText("反馈已收到 · 做完了").waitFor();
  await verifyStatusColor(done, ".receipt", "rgb(40, 94, 153)");
  await done.screenshot({ path: path.join(screenshots, "04-反馈成功回执.png") });

  const versions = (await getJSON(await context.request.get(apiPath + "/results"))).versions;
  assert.deepEqual(versions.map(row => [row.version, row.visits, row.opened, row.completed, row.feedback.length]), [
    [2, 1, 1, 1, 1], [1, 3, 3, 1, 3],
  ]);
  assert.deepEqual(versions[0].feedback.map(row => [row.status, row.step, row.note]), [["done", "", doneNote]]);
  assert.deepEqual(versions[1].feedback.filter(row => row.note === blockedNote).map(row => [row.status, row.step]), [["blocked", "核对第 3 行"]]);
  await page.reload();
  await page.getByText(blockedNote, { exact: true }).waitFor();
  assert.equal(await page.getByText(doneNote, { exact: true }).count(), 0);
  async function switchVersion(slug, visible, hidden, expected) {
    const reading = page.waitForResponse(r => r.url().endsWith("/results") && r.ok());
    await page.locator("#version").selectOption(slug);
    await reading;
    await page.getByText(visible, { exact: true }).waitFor();
    if (hidden) assert.equal(await page.getByText(hidden, { exact: true }).count(), 0);
    assert.deepEqual(await metrics(page), expected);
    assert.equal(await page.locator("#version").evaluate(el => el === document.activeElement), true);
  }
  await switchVersion(next.slug, doneNote, blockedNote, [1, 1, 1, 1]);
  await switchVersion(current.slug, blockedNote, doneNote, [3, 3, 1, 3]);
  await switchVersion("", doneNote, null, [4, 4, 2, 4]);
  await page.getByText(blockedNote, { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  report.flows.push(
    "真实本地拾句工具查出第 3 行，两种返回路径",
    "状态、卡住步骤和非空反馈的必填错误，校验期间 0 次提交请求",
    "一次浏览器连接失败后保留状态、步骤和原文，重载后同提交 ID 重试成功",
    "卡住和做完均提交 200、收到回执；重载读回既有回执",
    "同提交 ID 重放幂等，另标签新 ID 重复提交返回 409，计数无增量",
    "v1、v2 与全部版本筛选的真实请求、原文、状态、四项计数和键盘焦点",
  );
  report.resultsByVersion = versions.map(v => ({
    version: v.version, visits: v.visits, opened: v.opened, completed: v.completed, feedback: v.feedback.length,
  }));
  await doneContext.close();
  await context.close();
}

(async () => {
  const status = await fetch(origin + "/preview/status");
  assert.equal(status.ok, true);
  assert.deepEqual(await status.json(), { id: "zhiyu-a2-blue-preview-20261201", ready: true, qa: true },
    "Run verification against an isolated preview.py --qa instance.");
  await fs.mkdir(screenshots, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.ZHIYU_CHROME || undefined,
    args: ["--no-proxy-server"], headless: true,
  });
  report.browser.version = browser.version();
  try {
    const healthResponse = await fetch(origin + "/api/health");
    assert.equal(healthResponse.ok, true);
    const health = await healthResponse.json();
    assert.equal(health.version, "ae0355c-blue-local");
    assert.equal(health.db, "ok");
    report.build = health.version;
    const context = await visualChecks(browser);
    await exerciseFlows(browser, context);
    await fs.writeFile(path.join(screenshots, "verification.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("PASS: " + report.viewport.length + " layouts, " + report.contrast.length + " contrast checks, " + report.flows.length + " flow groups.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

