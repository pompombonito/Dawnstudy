// Run against a local production build with NEXT_PUBLIC_API_URL=http://localhost:8000.
// Use DAWNSTUDY_PLAYWRIGHT_PATH and DAWNSTUDY_AXE_PATH for external test installs.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mockStudy, quiz } from "./ui-rework-fixtures.mjs";

const playwright = await import(process.env.DAWNSTUDY_PLAYWRIGHT_PATH ? pathToFileURL(process.env.DAWNSTUDY_PLAYWRIGHT_PATH).href : "playwright");
const axe = process.env.DAWNSTUDY_AXE_PATH || createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const base = process.env.DAWNSTUDY_TEST_URL || "http://127.0.0.1:3044";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname), "Only use local builds with these fixtures");
const before = process.argv.includes("--before");
const mode = before ? "before" : "after";
const artifactDir = join(process.env.DAWNSTUDY_QA_DIR || "tmp/ui-rework", mode);
const engines = (process.env.DAWNSTUDY_ENGINES || "chromium,webkit,firefox").split(",");
const widths = (process.env.DAWNSTUDY_WIDTHS || "390,1440,320,375,430,768,1024,1920").split(",").map(Number);
const prepare = async page => {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};
await mkdir(artifactDir, { recursive: true });
const summary = { mode, base, engines: {}, errors: [], checks: [], axe: [], metrics: {} };
const save = () => writeFile(join(artifactDir, "results.json"), JSON.stringify(summary, null, 2));

async function createPage(browser, width, signed) {
  const context = await browser.newContext({
    colorScheme: "dark", reducedMotion: "reduce", locale: "en-US",
    viewport: { width, height: width <= 430 ? 844 : 960 }, hasTouch: width <= 768,
    serviceWorkers: "block",
  });
  const { submissions } = await mockStudy(context, base, signed);
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => summary.errors.push([width, signed, error.message]));
  return { context, page, submissions };
}

async function performanceRuns(browser, width) {
  const samples = [];
  for (let i = 0; i < 6; i++) {
    const { context, page } = await createPage(browser, width, false);
    try {
      await page.addInitScript(() => {
        window.sample = { cls: 0, lcp: null };
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.sample.cls += entry.value;
        }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) window.sample.lcp = Math.round(entry.startTime);
        }).observe({ type: "largest-contentful-paint", buffered: true });
      });
      await page.goto(base);
      await prepare(page);
      await page.waitForTimeout(1000);
      const sample = await page.evaluate(() => {
        const assets = performance.getEntriesByType("resource").filter(entry => entry.name.startsWith(location.origin + "/_next/static/") || entry.name.startsWith(location.origin + "/fonts/"));
        const bytes = ext => assets.filter(entry => new URL(entry.name).pathname.endsWith(ext)).reduce((sum, entry) => sum + entry.encodedBodySize, 0);
        return { ...window.sample, fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime),
          js: bytes(".js"), css: bytes(".css"), fonts: bytes(".woff2"), localAssets: assets.length, html: performance.getEntriesByType("navigation")[0].encodedBodySize };
      });
      if (i > 0) samples.push(sample);
    } finally { await context.close(); }
  }
  const median = Object.fromEntries(Object.keys(samples[0]).map(key => [key, samples.map(s => s[key]).sort((a, b) => a - b)[2]]));
  summary.metrics[width] = { median, samples };
  console.log("Cold guest median", width, median);
  await save();
}

async function capture(page, engine, width, state) {
  await prepare(page);
  const sizes = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth, theme: document.documentElement.dataset.colorTheme,
    unlabeled: [...document.querySelectorAll("button")].filter(b => b.getClientRects().length && !b.textContent.trim() && !b.title && !b.getAttribute("aria-label") && !b.getAttribute("aria-labelledby")).map(b => b.className),
  }));
  summary.checks.push({ engine, width, state, ...sizes });
  if (!before && sizes.overflow > 1) summary.errors.push([engine, width, state, "horizontal overflow", sizes.overflow]);
  if (!before && state === "landing" && !sizes.theme?.endsWith("-light")) summary.errors.push([engine, width, state, "dark guest", sizes.theme]);
  if (engine !== "chromium" || ![390, 1440].includes(width)) return;
  await page.screenshot({ path: join(artifactDir, state + "-" + width + ".png"), animations: "disabled", fullPage: width > 768 });
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: axe });
  const violations = await page.evaluate(async () => {
    const report = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return report.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, reason: n.failureSummary })) }));
  });
  summary.axe.push({ width, state, violations });
  if (violations.length) console.log("axe", width, state, violations.map(v => [v.id, v.nodes.length]));
  await save();
}

async function checkView(browser, engine, width, signed) {
  const { context, page, submissions } = await createPage(browser, width, signed);
  try {
    await page.goto(base);
    if (!signed) {
      const signIn = page.getByRole("button", { name: /sign in/i }).first();
      await signIn.waitFor();
      await capture(page, engine, width, "landing");
      if (!before) {
        if (width <= 430) {
          const browse = await page.getByRole("button", { name: "Browse files" }).boundingBox();
          const bar = await page.locator(".mobile-bottom-nav").boundingBox();
          assert.ok(browse.y + browse.height < bar.y, "Browse files should be in the first viewport");
        }
        if (width <= 900) {
          const more = page.getByRole("button", { name: "More", exact: true });
          await more.focus();
          await page.keyboard.press("Enter");
          await page.getByRole("dialog").getByRole("button", { name: "Voice review" }).waitFor();
          await page.keyboard.press("Escape");
          assert.ok(await more.evaluate(node => document.activeElement === node), "More must regain focus");
        }
        await signIn.focus();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        await capture(page, engine, width, "sign-in");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.ok(await signIn.evaluate(element => document.activeElement === element), "Focus should return to sign in");
      }
      return;
    }
    await page.getByText(quiz.title, { exact: true }).first().waitFor();
    await capture(page, engine, width, "desk");
    const library = page.getByRole("button", { name: /^(my )?library(\s*\d+)?$/i });
    await library.first().click();
    const openCard = page.getByRole("button").filter({ hasText: quiz.title }).first();
    await openCard.waitFor();
    await capture(page, engine, width, "library");
    if (!before) {
      const search = page.getByRole("searchbox", { name: "Search saved sets" });
      await search.fill("no such title");
      await page.getByRole("button", { name: "Clear search" }).click();
      await search.fill("Cell structure");
      assert.equal(await page.locator(".recent-card").count(), 1);
    }
    await openCard.click();
    const panel = page.locator(".result-panel");
    await panel.getByText(quiz.items[0].question, { exact: true }).waitFor();
    await capture(page, engine, width, "study");
    assert.equal(await panel.locator(".answer-explanation").count(), 0, "Should hide explanation before an answer");
    await panel.locator(".choice-option").filter({ hasText: quiz.items[0].answer }).click();
    await panel.getByText(quiz.items[0].explanation, { exact: true }).waitFor();
    if (!before && width < 768) await panel.locator(".study-controls").evaluate(el => el.scrollIntoView({ block: "end" }));
    await capture(page, engine, width, "feedback");
    await panel.getByRole("button", { name: "Next", exact: true }).click();
    await panel.getByText(quiz.items[1].question, { exact: true }).waitFor();
    assert.equal(await panel.locator(".answer-explanation").count(), 0);
    await capture(page, engine, width, "long-question");
    if (!before && [320, 390, 1440].includes(width)) {
      await page.reload();
      await page.getByText(quiz.title, { exact: true }).first().waitFor();
      const picker = page.locator(".theme-toggle");
      await picker.click();
      const popover = page.locator(".theme-picker-popover");
      await popover.getByRole("tab", { name: "Characters" }).click();
      await popover.getByRole("radio", { name: "Pompompurin" }).locator("..").click();
      await popover.getByRole("radio", { name: "Dark" }).locator("..").click();
      await page.waitForFunction(() => document.documentElement.dataset.colorTheme === "pompompurin-dark");
      await capture(page, engine, width, "appearance");
      await page.keyboard.press("Escape");
      assert.ok(await picker.evaluate(element => element === document.activeElement));
      await page.reload();
      await page.getByText(quiz.title, { exact: true }).first().waitFor();
      await page.waitForFunction(() => document.documentElement.dataset.colorTheme === "pompompurin-dark");
      await page.getByRole("button", { name: /Import questionnaire/i }).click();
      const source = quiz.items.map((card, i) => [i + 1 + ". " + card.question, ...card.options.map((text, n) => "ABCD"[n] + ". " + text), "Answer: " + card.answer, "Explanation: " + card.explanation].join("\n")).join("\n\n");
      await page.locator("input[type=file][multiple]").setInputFiles({ name: "biology.txt", mimeType: "text/plain", buffer: Buffer.from(source) });
      await page.getByRole("button", { name: "Choose practice" }).click();
      await page.getByRole("button", { name: /Multiple choice/i }).first().click();
      await capture(page, engine, width, "practice-options");
      await page.getByRole("button", { name: /Review & create/i }).click();
      await capture(page, engine, width, "review-options");
      await page.getByRole("button", { name: /Create study set/i }).click();
      await panel.getByText(quiz.items[0].question, { exact: true }).waitFor();
      assert.equal(submissions.length, 1);
      assert.equal(submissions[0].get("input_mode"), "questionnaire");
      assert.equal(submissions[0].get("format"), "multiple_choice");
      assert.equal(submissions[0].get("files").name, "biology.txt");
      await panel.getByRole("combobox", { name: "Test pace" }).selectOption("0");
      await panel.getByRole("button", { name: /Start practice/i }).click();
      const practice = page.locator(".practice-panel");
      for (const [index, card] of quiz.items.entries()) {
        await practice.locator(".practice-choice").filter({ hasText: card.answer }).click();
        if (!index) await capture(page, engine, width, "practice");
        const last = index === quiz.items.length - 1;
        await practice.getByRole("button", { name: last ? "Finish test" : "Next", exact: true }).click();
      }
      await practice.getByText(quiz.items[0].explanation, { exact: true }).waitFor();
      await capture(page, engine, width, "practice-results");
    }
  } catch (error) {
    console.error(engine, width, signed, error.message.slice(0, 450));
    summary.errors.push([engine, width, signed, error.message.slice(0, 450)]);
    await page.screenshot({ path: join(artifactDir, "failure-" + engine + "-" + width + "-" + signed + ".png") }).catch(() => {});
  } finally { await context.close(); }
}

for (const engine of engines) {
  const executablePath = engine === "chromium" ? process.env.DAWNSTUDY_BROWSER : undefined;
  const browser = await playwright[engine].launch({ headless: true, executablePath });
  try {
    summary.engines[engine] = browser.version();
    if (engine === "chromium" && !process.argv.includes("--skip-perf")) {
      for (const width of [390, 1440]) await performanceRuns(browser, width);
    }
    if (!process.argv.includes("--perf-only")) for (const width of widths) {
      for (const signed of [false, true]) await checkView(browser, engine, width, signed);
      console.log(engine, width, "checked");
      await save();
    }
  } finally {
    await browser.close();
    await save();
  }
}
console.log("Checked", summary.checks.length, "views, errors", summary.errors.length);
assert.deepEqual(summary.errors, []);
if (!before) assert.deepEqual(summary.axe.flatMap(scan => scan.violations), []);
