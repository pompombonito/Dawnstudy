import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = await import(pathToFileURL(process.env.DAWNSTUDY_PLAYWRIGHT_PATH || join(tmpdir(), "dawn-qa/node_modules/playwright-core/index.mjs")).href);
const base = process.env.DAWNSTUDY_TEST_URL || "http://127.0.0.1:3044";
const artifacts = join(tmpdir(), "dawnstudy-theme-qa");
await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.DAWNSTUDY_BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const characters = [["cinnamoroll", "Cinnamoroll"], ["pompompurin", "Pompompurin"], ["kuromi", "Kuromi"], ["hello-kitty", "Hello Kitty"], ["classic", "Classic"], ["ocean", "Ocean"], ["sepia", "Sepia"], ["forest", "Forest"]];
const errors = [], savedThemes = [], metrics = [];
let profile = { user_id: "theme-student", nickname: "June", avatar_id: "kuromi", gender: "prefer-not-to-say", theme: "dark", discoverable: false, companion_id: "cat", companion_name: "Miso", onboarded: true, terms_version: "2026-10-30", terms_accepted_at: "now", key_fingerprint: "", public_key: null };

async function context(storage = {}, width = 1440) {
  const c = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: "dark", reducedMotion: "reduce" });
  if (Object.keys(storage).length) await c.addInitScript(values => {
    if (!sessionStorage.getItem("theme-qa-seeded")) {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
      sessionStorage.setItem("theme-qa-seeded", "1");
    }
  }, storage);
  await c.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(base).origin) return route.continue();
    if (url.origin !== "http://localhost:8000") return route.abort();
    const method = route.request().method();
    let data = {};
    if (url.pathname === "/api/models") data = { models: [] };
    else if (url.pathname === "/api/auth/me") data = { id: "theme-student", username: "june", email: "june@ceu.edu.ph", display_name: "June" };
    else if (url.pathname === "/api/study-sets" || url.pathname === "/api/study-shares") data = [];
    else if (url.pathname === "/api/generation-jobs") data = { job: null };
    else if (url.pathname === "/api/progress") data = { total_reviews: 0, reviewed_today: 0, accuracy: 0, current_streak: 0, best_streak: 0, due_count: 0, total_cards: 0, week: [] };
    else if (url.pathname === "/api/community/bootstrap") data = { profile, friends: [], incoming: [], outgoing: [], blocked: [], invitations: [], terms_version: "2026-10-30" };
    else if (url.pathname === "/api/community/profile" && method === "PUT") {
      profile = { ...profile, ...route.request().postDataJSON() };
      savedThemes.push(profile.theme);
      data = profile;
    } else if (url.pathname.startsWith("/api/shared/")) data = { title: "Shared biology", type: "flashcards", items: [{ question: "What carries cellular energy?", answer: "ATP" }], sources: [] };
    else if (url.pathname === "/api/community/safety-policy") data = {};
    else data = { ok: true };
    await route.fulfill({ status: method === "OPTIONS" ? 204 : 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" }, body: method === "OPTIONS" ? undefined : JSON.stringify(data) });
  });
  const p = await c.newPage();
  p.on("pageerror", error => errors.push(error.message));
  return { c, p };
}

async function themed(p, id) {
  await p.waitForFunction(expected => document.documentElement.dataset.colorTheme === expected, id);
  assert.equal(await p.locator("html").getAttribute("data-character"), id.replace(/-(light|dark)$/, ""));
  assert.equal(await p.locator("html").getAttribute("data-theme"), id.endsWith("-light") ? "light" : "dark");
}
async function open(p) {
  if (!await p.locator(".theme-picker-popover").isVisible()) await p.locator(".theme-toggle").click();
}
async function choose(p, name, mode) {
  await open(p);
  const panel = p.locator(".theme-picker-popover");
  const classic = ["Classic", "Ocean", "Forest", "Sepia"].includes(name);
  await panel.getByRole("tab", { name: classic ? "Classic" : "Characters", exact: true }).click();
  await panel.getByRole("radio", { name, exact: true }).locator("..").click();
  await panel.getByRole("radio", { name: mode === "light" ? "Light" : "Dark", exact: true }).locator("..").click();
}
async function noOverflow(p) {
  const size = await p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
  assert.ok(size.scroll <= size.width + 1, `Overflow ${size.scroll} > ${size.width}`);
  const box = await p.locator(".theme-picker-popover").boundingBox();
  if (box) assert.ok(box.x >= 0 && box.x + box.width <= size.width + 1, "Theme choices must fit the viewport");
}
async function contrast(p) {
  return p.evaluate(() => {
    const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = canvas.height = 1;
    const rgba = value => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
    const lum = c => c.slice(0, 3).map(x => { const s = x / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }).reduce((a, x, i) => a + x * [.2126, .7152, .0722][i], 0);
    return ["body", "#workspace-title", "#creator-title", ".desk-heading p", ".material-mode-description", ".creator-footer-note", ".nav-item", ".type-card", ".creator-next", ".theme-picker-heading strong", ".theme-mode-option.is-selected", ".theme-mode-option:not(.is-selected)", ".theme-classic-description"].flatMap(selector => {
      const el = document.querySelector(selector);
      if (!el || !el.getClientRects().length) return [];
      let bg = el, color;
      do { color = rgba(getComputedStyle(bg).backgroundColor); if (color[3] > 250) break; bg = bg.parentElement; } while (bg);
      if (!bg) color = rgba(getComputedStyle(document.body).backgroundColor);
      const fg = rgba(getComputedStyle(el).color), a = lum(fg), b = lum(color);
      return [{ selector, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }];
    });
  });
}

try {
  const guest = await context({ dawnstudy_guest_theme_v1: "forest-dark" });
  const html = await (await guest.c.request.get(base)).text();
  assert.match(html, /data-character="classic"/);
  assert.match(html, /data-color-theme="classic-light"/);
  await guest.p.goto(base);
  await guest.p.getByRole("button", { name: /sign in/i }).first().waitFor();
  await themed(guest.p, "classic-light");
  assert.equal(await guest.p.locator(".theme-toggle").count(), 0);
  assert.equal(await guest.p.evaluate(() => localStorage.getItem("dawnstudy_guest_theme_v1")), "forest-dark");
  await guest.p.screenshot({ path: join(artifacts, "guest-desktop.png"), fullPage: true, animations: "disabled" });

  const signed = await context({ dawnstudy_session_v1: "theme-student", dawnstudy_theme_v1: "dark", dawnstudy_guest_theme_v1: "pompompurin-light" });
  await signed.p.goto(base);
  await signed.p.locator(".theme-toggle").waitFor();
  await themed(signed.p, "kuromi-dark");
  const papers = new Set();
  for (const [id, name] of characters) for (const mode of ["light", "dark"]) {
    await choose(signed.p, name, mode);
    await themed(signed.p, `${id}-${mode}`);
    assert.equal(await signed.p.evaluate(() => localStorage.getItem("dawnstudy_theme_v1")), `${id}-${mode}`);
    const colors = await signed.p.evaluate(() => ({ paper: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(), ink: getComputedStyle(document.body).color, accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() }));
    papers.add(JSON.stringify(colors));
    if (["classic", "ocean", "forest", "sepia"].includes(id)) {
      assert.equal(await signed.p.locator(".character-theme-mascot").count(), 0);
      assert.equal(await signed.p.locator(".theme-trigger-avatar.ds-avatar").count(), 0);
      assert.equal(await signed.p.locator(".theme-picker-popover .ds-avatar").count(), 0);
    }
    const checks = await contrast(signed.p);
    for (const check of checks) assert.ok(check.ratio >= 4.5, `${id}-${mode} ${check.selector} contrast ${check.ratio}`);
    metrics.push({ id: `${id}-${mode}`, colors, contrast: checks });
    await noOverflow(signed.p);
    await signed.p.keyboard.press("Escape");
    await signed.p.screenshot({ path: join(artifacts, `${id}-${mode}.png`), fullPage: true, animations: "disabled" });
  }
  assert.equal(papers.size, 16);
  await signed.p.reload();
  await themed(signed.p, "forest-dark");
  for (const width of [320, 390, 768, 1440]) {
    await signed.p.setViewportSize({ width, height: 900 });
    await open(signed.p);
    await noOverflow(signed.p);
    await signed.p.screenshot({ path: join(artifacts, `picker-${width}.png`), fullPage: true, animations: "disabled" });
    await signed.p.keyboard.press("Escape");
    assert.ok(await signed.p.locator(".theme-toggle").evaluate(el => el === document.activeElement));
  }
  await guest.p.goto(`${base}/shared/theme-qa`);
  await guest.p.getByRole("heading", { name: "Shared biology" }).waitFor();
  await themed(guest.p, "forest-dark");
  await choose(guest.p, "Cinnamoroll", "light");
  await themed(guest.p, "cinnamoroll-light");
  const sharedPaper = await guest.p.locator(".shared-shell").evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(sharedPaper, "rgb(238, 245, 250)");
  await guest.p.goto(base);
  await themed(guest.p, "classic-light");
  assert.equal(await guest.p.evaluate(() => localStorage.getItem("dawnstudy_guest_theme_v1")), "cinnamoroll-light");
  await guest.c.close();

  await choose(signed.p, "Hello Kitty", "light");
  await signed.p.waitForFunction(() => localStorage.getItem("dawnstudy_theme_v1") === "hello-kitty-light");
  await signed.p.waitForTimeout(250);
  assert.equal(profile.theme, "hello-kitty-light");
  assert.ok(savedThemes.includes("hello-kitty-light"));
  await signed.p.reload();
  await themed(signed.p, "hello-kitty-light");
  await signed.p.goto(`${base}/shared/theme-qa`);
  await signed.p.getByRole("heading", { name: "Shared biology" }).waitFor();
  await themed(signed.p, "hello-kitty-light");
  await choose(signed.p, "Ocean", "dark");
  await signed.p.waitForTimeout(300);
  assert.equal(profile.theme, "ocean-dark");
  await signed.p.goto(base);
  await themed(signed.p, "ocean-dark");
  await signed.p.getByRole("button", { name: "Sign out", exact: true }).first().click();
  await themed(signed.p, "classic-light");
  await signed.p.reload();
  await themed(signed.p, "classic-light");
  await signed.c.close();
  const fresh = await context({ dawnstudy_theme_v1: "hello-kitty-dark" });
  await fresh.p.goto(base);
  await themed(fresh.p, "classic-light");
  await fresh.c.close();
  const legacy = await context({ dawnstudy_guest_theme_v1: "pochacco-dark" }, 390);
  await legacy.p.goto(`${base}/shared/theme-qa`);
  await legacy.p.getByRole("heading", { name: "Shared biology" }).waitFor();
  await themed(legacy.p, "forest-dark");
  await open(legacy.p);
  await legacy.p.locator(".theme-picker-popover").getByRole("tab", { name: "Characters", exact: true }).click();
  assert.equal(await legacy.p.getByRole("radio", { name: "Pochacco", exact: true }).count(), 0);
  assert.equal(await legacy.p.locator(".theme-character-fieldset input").count(), 4);
  await legacy.p.getByRole("tab", { name: "Characters", exact: true }).press("ArrowLeft");
  assert.equal(await legacy.p.getByRole("tab", { name: "Classic", exact: true }).getAttribute("aria-selected"), "true");
  await legacy.p.screenshot({ path: join(artifacts, "classic-picker-mobile.png"), fullPage: true, animations: "disabled" });
  await legacy.c.close();
  assert.deepEqual(errors, []);
  await writeFile(join(artifacts, "theme-checks.json"), JSON.stringify(metrics, null, 2));
  console.log("PASS all sixteen themes, classic appearance without character graphics, Pochacco migration, persistence, contrast and responsive picker.");
  console.log(`Screenshots: ${artifacts}`);
} finally { await browser.close(); }
