const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require(process.env.ZHIYU_PLAYWRIGHT
  || "playwright");

const paletteOnly = process.argv.includes("--palette-only");
const origin = process.argv.slice(2).find(arg => !arg.startsWith("--")) || "http://127.0.0.1:4192";
const screenshots = path.join(__dirname, "qa-output");
const widths = paletteOnly ? [390] : [390, 320, 375, 414, 768, 1280];
const statusColors = {
  done: ["rgb(237, 247, 241)", "rgb(32, 99, 68)"],
  blocked: ["rgb(255, 244, 222)", "rgb(131, 86, 9)"],
  error: ["rgb(253, 237, 235)", "rgb(173, 62, 62)"],
};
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

async function verifyStatusColor(page, selector, status, width = "3px") {
  const [fill, ink] = statusColors[status];
  const actual = await page.locator(selector).first().evaluate(el => {
    const { backgroundColor, color, borderInlineStartColor, borderInlineStartWidth } = getComputedStyle(el);
    return { backgroundColor, color, borderInlineStartColor, borderInlineStartWidth };
  });
  assert.deepEqual(actual, {
    backgroundColor: fill, color: ink,
    borderInlineStartColor: ink, borderInlineStartWidth: width,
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
      await verifyStatusColor(page, ".state.blocked", "blocked");
      await verifyStatusColor(page, ".state.done", "done");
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
      const palette = await page.evaluate(() =>
        [".a2-page", ".question", ".invitation", ".excerpt", ".excerpt mark", "#open-tool"]
          .map(selector => getComputedStyle(document.querySelector(selector)).backgroundColor));
      assert.deepEqual(palette, [
        "rgb(248, 250, 253)", "rgb(255, 241, 229)", "rgb(255, 255, 255)", "rgb(250, 245, 235)",
        "rgb(208, 226, 252)", "rgb(40, 92, 168)",
      ]);
      assert.equal(await page.locator(".invitation").evaluate(el => getComputedStyle(el).borderTopColor), "rgb(215, 224, 235)");
      await page.screenshot({ path: path.join(screenshots, "01-试用首屏.png") });
      await verifyFont(page, "reader");
      await focusAndCheck(page, "#open-tool");
      await measure(page, [
        ["标题正文", ".hero h1", ".a2-page"], ["蓝色标题", ".hero h1 span+span", ".a2-page"],
        ["首屏辅助文字", ".hero p", ".a2-page"], ["问题正文", ".question h2", ".question"],
        ["问题标签", ".question-label", ".question"], ["摘录标注", ".excerpt figcaption", ".excerpt"],
        ["问题来源", ".scene-source", ".scene-source"], ["匹配理由", ".reason p+p", ".invitation"],
        ["高亮摘录", ".excerpt mark", ".excerpt mark"], ["主按钮", "#open-tool", "#open-tool"],
        ["次按钮", ".actions .secondary", ".actions .secondary"],
        ["主按钮焦点", "#open-tool", ".a2-page", "outlineColor", 3],
        ["次按钮边界", ".actions .secondary", ".a2-page", "borderTopColor", 3],
      ]);
    }

    await page.getByRole("link", { name: "已试用，填写反馈" }).first().click();
    await feedback(page).waitFor();
    await choices(page).nth(1).check();
    await step(page).fill("核对候选原话");
    await layout(page, width, "返回反馈", ".form-submit");
    if (width === 390) {
      await page.evaluate(() => document.activeElement.blur());
      await verifyStatusColor(page, ".choice:has(:checked)", "blocked", "1px");
      await page.screenshot({ path: path.join(screenshots, "02-返回反馈.png") });
      await verifyFont(page, "feedback");
      await page.locator("#note").focus();
      await page.keyboard.press("Shift+Tab");
      assert.equal(await step(page).evaluate(el => el.matches(":focus-visible")), true);
      await measure(page, [
        ["选中文案", ".choice:has(:checked)", ".choice:has(:checked)"],
        ["选中轮廓", ".choice:has(:checked)", ".choice:has(:checked)", "borderTopColor", 3],
        ["输入文本", "#step", "#step"], ["输入边界", "#note", "#feedback", "borderTopColor", 3],
        ["表单辅助文字", ".form-hint", "#feedback"], ["返回链接", ".back-link", "rgb(220, 232, 244)"],
        ["输入焦点", "#step", "#feedback", "outlineColor", 3],
        ["反馈按钮", ".form-submit", ".form-submit"],
      ]);
    }
  }
  assert.deepEqual(errors, []);
  await page.close();
  return context;
}

async function verifyArchivedReceipt(page, version) {
  const receipt = page.locator(".receipt");
  assert.equal(await receipt.locator(".feedback-archive-label").innerText(), "已归入 v" + version);
  const colors = await receipt.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.color, style.borderTopColor];
  });
  assert.deepEqual(colors, ["rgb(255, 255, 255)", "rgb(34, 59, 86)", "rgb(180, 203, 238)"]);
}

async function verifyDashboardEntry(page, original, version, state) {
  const exactNote = page.getByText(original, { exact: true });
  const entry = page.locator(".feedback-entry").filter({ has: exactNote });
  await entry.waitFor();
  assert.equal(await entry.locator("blockquote").innerText(), original);
  assert.equal(await entry.locator(".feedback-entry-head .small").innerText(), "v" + version);
  assert.equal(await entry.locator(".state").innerText(), state);
}

async function openTool(page, returnFromTool) {
  const popup = page.waitForEvent("popup");
  const event = changed(page, "/open");
  await page.locator("#open-tool").click();
  const tool = await popup;
  assert.equal((await event).status(), 200);
  await tool.getByRole("heading", { name: "拾句 · 访谈证据摘录" }).waitFor();
  await tool.getByRole("button", { name: "查找候选原话" }).click();
  const candidate = tool.locator('#quotes .locate[data-line="3"]');
  await candidate.click();
  const original = tool.locator('#shiju-transcript [data-source="3"][data-selected="true"]');
  await original.waitFor();
  assert.equal(await candidate.getAttribute("aria-pressed"), "true");
  assert.equal(await original.evaluate(row => row === document.activeElement), true);
  const sentence = await original.locator(".source-text").innerText();
  assert.equal(await candidate.locator("..").locator(".candidate-text").innerText(), sentence);
  assert.equal(sentence, "丙：如果每句引用都有原文位置，我就能当场核对。");
  report.shiju = { originalLine: 3, sentence, matchedCandidate: true, sourceFocused: true };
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
  await verifyStatusColor(blocked, "#feedback-error", "error");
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
  await verifyArchivedReceipt(blocked, 1);
  assert.equal(await blocked.locator("#reader-feedback.feedback-fresh-receipt").count(), 1);
  await blocked.reload();
  await blocked.getByText("反馈已收到 · 卡住了").waitFor();
  assert.equal(await blocked.locator("#feedback").count(), 0);
  await verifyArchivedReceipt(blocked, 1);
  assert.equal(await blocked.locator(".feedback-fresh-receipt").count(), 0);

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
  await verifyDashboardEntry(page, blockedNote, 1, "卡住了");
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
  const doneNote = "【自动验收】做完了，原稿第 3 行：" + report.shiju.sentence;
  await note(done).fill(doneNote);
  const doneCommit = changed(done, "/feedback");
  await submit(done).click();
  const doneResponse = await doneCommit;
  assert.equal(doneResponse.request().postDataJSON().step, "");
  assert.equal((await getJSON(doneResponse)).receipt.status, "done");
  await done.getByText("反馈已收到 · 做完了").waitFor();
  await verifyArchivedReceipt(done, 2);
  assert.equal(await done.locator("#reader-feedback.feedback-fresh-receipt").count(), 1);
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
  await verifyDashboardEntry(page, doneNote, 2, "自报做完");
  await switchVersion(current.slug, blockedNote, doneNote, [3, 3, 1, 3]);
  await verifyDashboardEntry(page, blockedNote, 1, "卡住了");
  report.readerRoundTrip = { sourceLine: report.shiju.originalLine, feedback: doneNote,
    receiptVersion: 2, dashboardVersion: 2, dashboardVerbatimMatches: true, apiVerbatimMatches: true,
    previousVersionFeedbackVersion: 1, versionFilterChecked: true };
  await switchVersion("", doneNote, null, [4, 4, 2, 4]);
  await page.getByText(blockedNote, { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  report.flows.push(
    "真实本地拾句定位原稿第 3 行，候选与原句一致，两种返回路径",
    "状态、卡住步骤和非空反馈的必填错误，校验期间 0 次提交请求",
    "一次浏览器连接失败后保留状态、步骤和原文，重载后同提交 ID 重试成功",
    "卡住和做完均提交 200、收到回执；重载读回既有回执",
    "同提交 ID 重放幂等，另标签新 ID 重复提交返回 409，计数无增量",
    "v1、v2 回执与实收原文逐字核对，版本筛选、状态、四项计数和键盘焦点",
  );
  report.resultsByVersion = versions.map(v => ({
    version: v.version, visits: v.visits, opened: v.opened, completed: v.completed, feedback: v.feedback.length,
  }));
  await doneContext.close();
  await context.close();
}

async function verifyPaletteFeedback(browser, context) {
  const page = await context.newPage();
  const completed = await browser.newContext(flags);
  for (const [tab, state, copy] of [
    [page, "blocked", "【验收】卡在核对第 3 行上下文。"],
    [await completed.newPage(), "done", "【验收】在原稿第 3 行找到了原话。"],
  ]) {
    await tab.goto(origin + "/preview/feedback");
    await feedback(tab).waitFor();
    await choices(tab).nth(state === "done" ? 0 : 1).check();
    await verifyStatusColor(tab, ".choice:has(:checked)", state, "1px");
    assert.notEqual(await tab.locator("input:checked").evaluate(el => getComputedStyle(el).backgroundImage), "none");
    await measure(tab, [
      [state + " 选中文案", ".choice:has(:checked)", ".choice:has(:checked)"],
      [state + " 选中轮廓", ".choice:has(:checked)", ".choice:has(:checked)", "borderTopColor", 3],
    ]);
    if (state === "blocked") {
      await step(tab).fill("核对候选原话");
      await submit(tab).click();
      await error(tab).waitFor();
      assert.equal(await error(tab).innerText(), "请填写本次的具体反馈。");
      assert.equal(await note(tab).getAttribute("aria-invalid"), "true");
      await verifyStatusColor(tab, "#feedback-error", "error");
      await measure(tab, [
        ["错误文字", "#feedback-error", "#feedback-error"],
        ["错误边界", "#note", "#feedback", "borderTopColor", 3],
      ]);
      await tab.screenshot({ path: path.join(screenshots, "05-反馈错误提示.png") });
    }
    await note(tab).fill(copy);
    const accepted = changed(tab, "/feedback");
    await submit(tab).click();
    assert.equal((await getJSON(await accepted)).receipt.status, state);
    await tab.getByText(state === "done" ? "反馈已收到 · 做完了" : "反馈已收到 · 卡住了").waitFor();
    await verifyArchivedReceipt(tab, 1);
    await measure(tab, [[state + " 回执", ".receipt", ".receipt"]]);
    const filename = state === "done" ? "04-反馈成功回执.png" : "06-卡住反馈回执.png";
    await tab.screenshot({ path: path.join(screenshots, filename) });
  }
  await page.goto(origin + "/preview/dashboard");
  await page.getByText("【验收】在原稿第 3 行找到了原话。", { exact: true }).waitFor();
  await page.getByText("【验收】卡在核对第 3 行上下文。", { exact: true }).waitFor();
  await verifyStatusColor(page, ".state.done", "done");
  await verifyStatusColor(page, ".state.blocked", "blocked");
  report.flows.push("两种选中态及原有单选标记", "前端必填错误样式", "两种回执及看板真实读回");
  await completed.close();
  await context.close();
}

async function verifyMotion(browser) {
  const context = await browser.newContext({ ...flags, reducedMotion: "no-preference" });
  await context.addInitScript(() => {
    // Advance the animation clock while drawing on the actual app canvases.
    const callbacks = new Map();
    let sequence = 0;
    window.requestAnimationFrame = callback => {
      callbacks.set(++sequence, callback);
      return sequence;
    };
    window.cancelAnimationFrame = id => callbacks.delete(id);
    window.advanceA2Motion = time => {
      const current = [...callbacks.values()];
      callbacks.clear();
      for (const render of current) render(10000 + time);
    };
    window.queuedA2Frames = () => callbacks.size;
    window.a2Draws = { squares: 0, discs: 0, rings: 0, tileAlpha: [] };
    const proto = CanvasRenderingContext2D.prototype;
    for (const method of ["clearRect", "roundRect", "arc", "stroke"]) {
      const original = proto[method];
      proto[method] = function (...args) {
        if (this.canvas.matches(".a2-hero-beam")) {
          if (method === "clearRect") Object.assign(a2Draws, { squares: 0, discs: 0, rings: 0 });
          if (method === "roundRect") a2Draws.squares++;
          if (method === "arc") a2Draws.discs++;
          if (method === "stroke") a2Draws.rings++;
        } else if (this.canvas.matches(".a2-hero-ambient")) {
          if (method === "clearRect") a2Draws.tileAlpha = [];
          if (method === "roundRect") a2Draws.tileAlpha.push(Math.round(this.globalAlpha * 10000));
        }
        return original.apply(this, args);
      };
    }
  });
  const page = await context.newPage();
  try {
    await page.goto(origin + "/preview");
    await page.locator("#open-tool").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const motion = await page.evaluate(() => {
      function sample(time) {
        advanceA2Motion(time);
        const canvas = document.querySelector(".a2-hero-beam");
        const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        let lit = 0;
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) lit++;
        return { ...a2Draws, lit };
      }
      return { intro: sample(0), beam: sample(640), burst: sample(1160), settled: sample(1500),
        first: sample(2150), other: sample(3590), repeat: sample(8550) };
    });
    assert.equal(motion.intro.lit, 0);
    assert.ok(motion.beam.lit > 180 && motion.beam.rings === 52, "追光亮尾");
    assert.equal(motion.burst.rings, 1, "扩散一次");
    assert.equal(motion.burst.discs + motion.burst.squares - 3, 8, "八颗粒子");
    assert.equal(motion.settled.lit, 0);
    assert.equal(motion.first.tileAlpha.length, 43);
    assert.notDeepEqual(motion.first.tileAlpha, motion.other.tileAlpha);
    assert.deepEqual(motion.first.tileAlpha, motion.repeat.tileAlpha, "6.4 秒循环");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => queuedA2Frames() === 0, null, { polling: 25 });
    assert.equal(await page.evaluate(() => a2Draws.tileAlpha.length), 43);
    const first = await page.screenshot();
    await page.waitForTimeout(250);
    assert.deepEqual(await page.screenshot(), first, "减少动态效果时首屏静止");

    for (const [route, anchor, selector, animation, duration] of [
      ["/preview/feedback", "#feedback", ".feedback-page", "feedback-cluster-cycle", 9200],
      ["/preview/dashboard", "#version", ".a2-tiles", "a2-tile-wave", 9000],
    ]) {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(origin + route);
      await page.locator(anchor).waitFor();
      const layer = page.locator(selector);
      const timings = await layer.evaluate((node, animation) => node.getAnimations({ subtree: true })
        .filter(effect => effect.animationName === animation).map(effect => effect.effect.getTiming().duration), animation);
      assert.ok(timings.length > 0 && timings.every(value => value === duration), route);
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await layer.evaluate(node => node.getAnimations({ subtree: true }).length), 0, route);
    }
    report.motion = { trial: { beam: true, burstRings: 1, particles: 8, squares: 43, loopSeconds: 6.4 },
      feedbackLoopSeconds: 9.2, dashboardLoopSeconds: 9, reducedMotion: ["试用首屏", "返回反馈", "开发者看板"] };
  } finally {
    await context.close();
  }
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
    if (paletteOnly) await verifyPaletteFeedback(browser, context);
    else await exerciseFlows(browser, context);
    await verifyMotion(browser);
    await fs.writeFile(path.join(screenshots, "verification.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("Motion: 6.4s trial, 9.2s feedback, 9s dashboard, reduced motion checked.");
    console.log("PASS: " + report.viewport.length + " layouts, " + report.contrast.length + " contrast checks, " + report.flows.length + " flow groups.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

