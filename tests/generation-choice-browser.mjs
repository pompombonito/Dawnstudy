import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { mockStudy, quiz } from "./ui-rework-fixtures.mjs";

const { chromium } = await import(process.env.DAWNSTUDY_PLAYWRIGHT_PATH ? pathToFileURL(process.env.DAWNSTUDY_PLAYWRIGHT_PATH).href : "playwright-core");
const browser = await chromium.launch({ executablePath: process.env.DAWNSTUDY_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const base = process.env.DAWNSTUDY_TEST_URL || "http://127.0.0.1:3044";

try {
  for (const [width, choice] of [[1440, "finish"], [390, "full"], [320, "unique"], [390, "timeout"]]) {
    const context = await browser.newContext({ viewport: { width, height: 740 }, reducedMotion: "reduce" });
    const errors = [], posts = [];
    await mockStudy(context, base, true, width === 390 ? "classic-dark" : "classic-light");
    let job = { job_id: "count-test", requested: 4, completed: 2, can_cancel: true, status: "queued",
      stage: "waiting", can_finish: true, finish_count: 2, message: "Waiting for service capacity." };
    const complete = decision => {
      const items = quiz.items.slice(0, 2).map((card, i) => ({
        ...card, source_refs: [i ? "YouTube captions · 00:34"
          : decision === "full" ? "AI-extracted YouTube notes · ~00:17"
          : decision === "unique" ? "AI-extracted YouTube notes · Note 1" : "AI-extracted YouTube notes · 02:33"]
      }));
      if (decision === "full") items.push(...quiz.items.slice(2));
      if (decision === "timeout") {
        while (items.length < 4) items.push({ ...items[0], card_id: "copy-" + items.length, practice_repeat: true });
      }
      job = { job_id: job.job_id, status: "complete", stage: "complete", can_cancel: false,
        completed: items.length, requested: items.length, count_choice: decision, message: "Ready",
        result: { ...quiz, source_url: "https://www.youtube.com/watch?v=3f_21N3wcX8", items, requested_count: items.length } };
    };
    await context.route("**/api/generation-jobs**", async route => {
      const request = route.request(), url = new URL(request.url());
      const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      let body = url.pathname.endsWith("/generation-jobs") ? { job } : job;
      if (request.method() === "POST") {
        const action = url.pathname.split("/").pop();
        if (action !== "acknowledge") {
          posts.push(action);
          if (action === "count" && url.searchParams.get("choice") === "full") {
            job = { ...job, status: "running", stage: "finishing", count_choice: "full",
              message: "Looking for more distinct questions…", completed: 3, can_finish: true, finish_count: 3 };
          } else complete("unique");
        }
        body = { ok: true };
      }
      return route.fulfill({ headers, json: body });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(base);
    const button = page.getByRole("button", { name: "Finish with 2 questions" });
    await button.waitFor();
    const box = await button.boundingBox();
    assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 740);
    if (choice === "finish") {
      await button.click();
    } else {
      job = { ...job, stage: "source_choice", can_finish: false, choice_remaining_ms: 28000, message: "Choose your question count." };
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /2 questions/);
      assert.match(await dialog.innerText(), /Some may repeat/);
      assert.equal(await dialog.evaluate(node => node.contains(document.activeElement) && node.scrollWidth <= node.clientWidth), true);
      await page.getByText("27s", { exact: true }).waitFor();
      if (choice === "timeout") complete("timeout");
      else await dialog.getByRole("button", { name: choice === "full" ? "Continue to 4 questions" : "Keep 2 questions" }).click();
    }
    if (choice === "full") {
      await page.getByRole("button", { name: "Finish with 3 questions" }).waitFor();
      assert.equal(await page.getByRole("dialog").count(), 0);
      complete("full");
    }
    if (choice === "timeout") {
      await page.getByRole("button", { name: "Got it" }).waitFor();
      assert.match(await page.getByRole("dialog").innerText(), /2 questions repeat to reach 4/);
      await page.getByRole("button", { name: "Got it" }).click();
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByText("Repeat for practice", { exact: true }).waitFor();
    }
    await page.locator(".result-panel").waitFor();
    const source = "https://www.youtube.com/watch?v=3f_21N3wcX8";
    const citation = page.getByRole("link", { name: /AI-extracted YouTube notes/ });
    assert.equal(await citation.getAttribute("href"), choice === "full" ? source + "&t=17s" : source);
    assert.doesNotMatch(await citation.innerText(), /02:33|Note 1/);
    if (choice === "finish") {
      await page.getByRole("button", { name: "Next", exact: true }).click();
      assert.equal(await page.getByRole("link", { name: /YouTube captions/ }).getAttribute("href"), source + "&t=34s");
    }
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(posts, choice === "timeout" ? [] : [choice === "finish" ? "finish" : "count"]);
    assert.deepEqual(errors, []);
    console.log("PASS", width, choice);
    await context.close();
  }
} finally {
  await browser.close();
}
