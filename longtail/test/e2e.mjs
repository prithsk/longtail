// E2E acceptance suite for Longtail UIs.
// Usage: node e2e.mjs <candidate_dir> [--only name] [--json]
// Assembles a site from the candidate's files + the official core.mjs + fixture engine/data,
// serves it locally, and drives it with Playwright against a mocked artifact runtime.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const HERE = path.dirname(new URL(import.meta.url).pathname);
const APP = path.resolve(HERE, "..");
const cand = path.resolve(process.argv[2] ?? path.join(APP, "build"));
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const asJson = process.argv.includes("--json");

// ---------- assemble site ----------
const site = fs.mkdtempSync(path.join(os.tmpdir(), "lt-site-"));
fs.cpSync(cand, site, { recursive: true, filter: (s) => !/node_modules|\/data\/|\/test\//.test(s) || s === cand });
fs.copyFileSync(path.join(APP, "core.mjs"), path.join(site, "core.mjs"));
fs.copyFileSync(path.join(HERE, "fixture", "engine.mjs"), path.join(site, "engine.mjs"));
fs.rmSync(path.join(site, "data"), { recursive: true, force: true });
fs.cpSync(path.join(HERE, "fixture", "data"), path.join(site, "data"), { recursive: true });
const MOCK = fs.readFileSync(path.join(HERE, "mock-claude.js"), "utf8");
const AXE = fs.readFileSync(path.join(APP, "node_modules", "axe-core", "axe.min.js"), "utf8");

const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(site, p);
  if (!f.startsWith(site) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": types[path.extname(f)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });

// ---------- fixtures ----------
const TODAY = "2026-11-23";
const TODAY_ANSWERS = ["Penguin", "Nepal", "Gold", "Guitar", "Cairo", "Tennis", "Car"];
const TODAY_PROMPTS = ["birds", "landlocked", "elements", "strings", "capitals", "sports", "wheels"];
function seedPlayers(n = 40) {
  const seed = {};
  const common = ["e:penguin", "e:switzerland", "e:oxygen", "e:guitar", "e:cairo", "e:soccer", "e:car"];
  const deep = ["e:kakapo", "e:eswatini", "e:hafnium", "e:koto", "e:gitega", "e:korfball", "e:gurney"];
  for (let i = 0; i < n; i++) {
    const keys = i < n - 1 ? common : deep;
    seed[`plays/p${String(i).padStart(3, "0")}`] = { days: { [TODAY]: { classic: { keys, prompts: TODAY_PROMPTS, score: i < n - 1 ? 100 + i : 650 } } } };
  }
  return seed;
}

const pageErrors = [];
const foreign = new Set();
async function open({ viewport = { width: 390, height: 844 }, mock = {}, theme = null, ctx = null, date = "2026-11-23T10:00:00-06:00", waitFor = '[data-testid="start-classic"], [data-testid="today-result"]', waitMs = 10000 } = {}) {
  const context = ctx ?? await browser.newContext({ viewport, timezoneId: "America/Chicago", locale: "en-US" });
  const page = await context.newPage();
  await page.clock.setSystemTime(new Date(date));
  await page.addInitScript(`window.__MOCK = ${JSON.stringify(mock)};\n${MOCK}`);
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));
  page.on("request", (r) => { const h = new URL(r.url()).hostname; if (!["127.0.0.1", "localhost", "fonts.googleapis.com", "fonts.gstatic.com", "cdnjs.cloudflare.com"].includes(h) && !r.url().startsWith("data:")) foreign.add(h); });
  await page.goto(BASE + "index.html");
  await page.waitForSelector(waitFor, { timeout: waitMs });
  if (theme) { await page.emulateMedia({ colorScheme: theme }); await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme); await page.waitForTimeout(150); }
  return { page, context };
}
const T = (id) => `[data-testid="${id}"]`;
async function startClassic(page) { await page.click(T("start-classic")); await page.waitForSelector(T("answer-input"), { state: "visible" }); }
async function answer(page, text) {
  await page.fill(T("answer-input"), text);
  await page.press(T("answer-input"), "Enter");
  await page.waitForFunction(() => { const f = document.querySelector('[data-testid="feedback"]'); return f && f.dataset.verdict && f.dataset.verdict !== "checking"; }, null, { timeout: 15000 });
  return page.getAttribute(T("feedback"), "data-verdict");
}
async function next(page) { await page.click(T("next-prompt")); }
async function idx(page) { return (await page.textContent(T("prompt-index"))).replace(/\s/g, ""); }
async function points(page) { return Number((await page.textContent(T("points"))).match(/\d+/)?.[0]); }
async function playAll(page, answers = TODAY_ANSWERS) {
  for (let i = 0; i < 7; i++) {
    await page.waitForFunction((k) => document.querySelector('[data-testid="prompt-index"]')?.textContent.replace(/\s/g, "").startsWith(`${k}/7`), i + 1);
    const v = await answer(page, answers[i]);
    if (v !== "accept") throw new Error(`prompt ${i + 1}: expected accept for ${answers[i]}, got ${v}`);
    await next(page);
  }
  await page.waitForSelector(T("results"), { state: "visible" });
}
function assert(c, msg) { if (!c) throw new Error(msg); }

// ---------- tests ----------
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test("home renders on a 360px phone without sideways scroll", async () => {
  const { page, context } = await open({ viewport: { width: 360, height: 740 } });
  const day = await page.textContent(T("day-label"));
  assert(/#?\s*4\b/.test(day), `day label should show #4, got "${day}"`);
  const sw = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(sw[0] <= sw[1] + 1, `horizontal overflow ${sw}`);
  assert(await page.isVisible(T("start-classic")), "start button visible");
  await context.close();
});

test("starting shows prompt 1/7, focused input, 25s timer", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert((await idx(page)).startsWith("1/7"), "prompt index");
  assert((await page.textContent(T("prompt-text"))).includes("A bird that can't fly"), "prompt text");
  assert(await page.evaluate(() => document.activeElement?.dataset?.testid === "answer-input"), "input focused");
  const t = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  assert(t >= 20 && t <= 25, `timer ${t}`);
  assert((await page.textContent(T("prompt-rules"))).length > 3, "rules shown");
  await context.close();
});

test("exact answer is accepted with points and a rarity basis", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert(await answer(page, "Penguin") === "accept", "accept");
  const p = await points(page); assert(p >= 10 && p <= 100, `points ${p}`);
  assert((await page.textContent(T("pick-rate"))).trim().length > 0, "pick-rate text");
  await next(page);
  assert((await idx(page)).startsWith("2/7"), "advanced");
  await context.close();
});

test("a corrected match is confirmed before it is scored; undo costs that try", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert(await answer(page, "Pengiun") === "confirm", "typo waits for confirmation");
  assert((await page.textContent(T("matched-as"))).includes("Penguin"), "matched-as shows canonical");
  const ptsShown = await page.evaluate(() => { const e = document.querySelector('[data-testid="points"]'); return !!(e && e.offsetParent !== null && /\d/.test(e.textContent)); });
  assert(!ptsShown, "points stay hidden until the match is kept");
  const before = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  await page.click(T("undo-match"));
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid="answer-input"]'); return i && !i.disabled && i.value === ""; });
  assert((await page.textContent(T("attempts-left"))).includes("2"), "undo used one try");
  const after = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  assert(after <= before, `undo refunded time: ${before} -> ${after}`);
  assert(await answer(page, "Ostrch") === "confirm", "second typo waits");
  await page.click(T("keep-match"));
  await page.waitForSelector(`${T("feedback")}[data-verdict="accept"]`, { timeout: 3000 });
  const p = await points(page); assert(p >= 10 && p <= 100, `points after keep ${p}`);
  await context.close();
});

test("a corrected match is kept automatically after a few seconds", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert(await answer(page, "Pengiun") === "confirm", "confirm state");
  await page.waitForSelector(`${T("feedback")}[data-verdict="accept"]`, { timeout: 6000 });
  assert((await points(page)) >= 10, "scored after auto-keep");
  await context.close();
});

test("a wrong answer keeps the turn alive for a retry", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert(await answer(page, "Seagull") === "reject", "reject");
  assert(!(await page.isDisabled(T("answer-input"))), "input enabled after reject");
  assert((await page.textContent(T("attempts-left"))).includes("2"), "2 attempts left");
  assert(await answer(page, "Emu") === "accept", "retry accepted");
  await context.close();
});

test("three wrong answers end the prompt with zero", async () => {
  const { page, context } = await open();
  await startClassic(page);
  for (const g of ["Seagull", "Crow", "Puffin"]) await answer(page, g);
  await page.waitForSelector(T("next-prompt"), { state: "visible" });
  assert(await page.isDisabled(T("answer-input")) || !(await page.isVisible(T("answer-input"))), "input closed after 3 misses");
  await context.close();
});

test("unsure answers go to Claude and the clock stops while it checks", async () => {
  const { page, context } = await open({ mock: { sampleDelayMs: 2500, sample: { takahe: { verdict: "accept", canonical: "Takahē", reason: "flightless rail" } } } });
  await startClassic(page);
  await page.fill(T("answer-input"), "Takahe");
  await page.press(T("answer-input"), "Enter");
  await page.waitForSelector(`${T("feedback")}[data-verdict="checking"]`, { timeout: 3000 });
  const t1 = await page.textContent(T("timer"));
  await page.waitForTimeout(1600);
  const t2 = await page.textContent(T("timer"));
  assert(t1 === t2, `timer moved while checking: ${t1} -> ${t2}`);
  await page.waitForSelector(`${T("feedback")}[data-verdict="accept"]`, { timeout: 8000 });
  assert((await page.textContent(T("matched-as"))).includes("Takah"), "shows Claude's canonical");
  const calls = await page.evaluate(() => window.__MOCK_LOG.sampleCalls.length);
  assert(calls === 1, `sample calls ${calls}`);
  await context.close();
});

test("when Claude is unavailable the answer is pending and can be appealed", async () => {
  const { page, context } = await open({ mock: { sampleMode: "not_granted" } });
  await startClassic(page);
  assert(await answer(page, "Moa") === "pending", "pending");
  await page.click(T("appeal-button"));
  await page.waitForSelector(T("appeal-sent"), { timeout: 5000 });
  const wrote = await page.evaluate(() => window.__MOCK_LOG.writes.some(w => w.path === "appeals/me-0001"));
  assert(wrote, "appeal written to db");
  await context.close();
});

test("the timer runs out and the prompt closes", async () => {
  const { page, context } = await open();
  await startClassic(page);
  await page.waitForTimeout(26500);
  const v = await page.getAttribute(T("feedback"), "data-verdict").catch(() => null);
  const i = await idx(page);
  assert(v === "timeout" || i.startsWith("2/7"), `expected timeout, got verdict=${v} index=${i}`);
  await context.close();
});

test("full dive: results, spoiler-safe share, review, percentile, db write", async () => {
  const { page, context } = await open({ mock: { seed: seedPlayers() } });
  await startClassic(page);
  await playAll(page);
  const rows = await page.$$eval(T("result-row"), els => els.map(e => Number(e.dataset.points)));
  assert(rows.length === 7, `7 result rows, got ${rows.length}`);
  const total = Number((await page.textContent(T("total-score"))).match(/\d+/)?.[0]);
  assert(total === rows.reduce((a, b) => a + b, 0), `total ${total} vs rows ${rows}`);
  const share = await page.inputValue(T("share-text")).catch(() => page.textContent(T("share-text")));
  assert(share.includes("Longtail #4") && !share.includes("Penguin"), "share has day, hides answers");
  await page.click(T("spoiler-toggle"));
  const share2 = await page.inputValue(T("share-text")).catch(() => page.textContent(T("share-text")));
  assert(share2.includes("||Penguin||"), "spoiler mode shows answers in ||tags||");
  assert(await page.isVisible(T("share-copy")), "copy button");
  const deep = await page.$$eval(`${T("review-prompt")}:first-of-type ${T("deep-answer")}`, els => els.length).catch(() => 0)
    || await page.$$eval(T("deep-answer"), els => els.length);
  assert(deep >= 3, `deep answers shown: ${deep}`);
  const pct = await page.textContent(T("percentile"));
  assert(/%/.test(pct), `percentile text "${pct}"`);
  const doc = await page.evaluate(() => window.__MOCK_STORE.get("plays/me-0001"));
  assert(doc?.days?.["2026-11-23"]?.classic?.keys?.length === 7, "play written to db");
  await context.close();
});

test("live counts drive rarity: crowded answers score low, rare ones high", async () => {
  const { page, context } = await open({ mock: { seed: seedPlayers() } });
  await startClassic(page);
  await answer(page, "Penguin");
  const p1 = await points(page);
  assert(p1 <= 25, `penguin should be cheap with 39/40 players, got ${p1}`);
  assert(/%/.test(await page.textContent(T("pick-rate"))), "pick-rate shows a percentage");
  await next(page);
  await answer(page, "Eswatini");
  const p2 = await points(page);
  assert(p2 >= 70, `eswatini should be deep, got ${p2}`);
  await context.close();
});

test("after finishing, home shows today's result and the streak", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Chicago" });
  const { page } = await open({ ctx: context });
  await startClassic(page);
  await playAll(page);
  await page.goto(BASE + "index.html");
  await page.waitForSelector(T("today-result"), { timeout: 10000 });
  assert(!(await page.isVisible(T("start-classic")).catch(() => false)), "no second ranked attempt");
  assert((await page.textContent(T("stats-streak"))).includes("1"), "streak 1");
  await context.close();
});

test("relaxed pace gives 45s and does not count for the streak", async () => {
  const { page, context } = await open();
  await page.selectOption(T("pace-select"), "relaxed");
  await startClassic(page);
  const t = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  assert(t >= 40 && t <= 45, `relaxed timer ${t}`);
  await playAll(page);
  await page.goto(BASE + "index.html");
  await page.waitForSelector(T("stats-streak"));
  assert(!(await page.textContent(T("stats-streak"))).match(/\b1\b/), "streak unchanged by relaxed play");
  await context.close();
});

test("herd mode rewards the most common answer", async () => {
  const { page, context } = await open({ mock: { seed: seedPlayers() } });
  await page.click(T("start-herd"));
  await page.waitForSelector(T("answer-input"));
  await answer(page, "Penguin");
  const p = await points(page);
  assert(p >= 80, `herd points for the most common answer: ${p}`);
  await context.close();
});

test("archive lists past days and plays them", async () => {
  const { page, context } = await open();
  await page.click(T("open-archive"));
  const n = await page.$$eval(T("archive-day"), els => els.length);
  assert(n >= 3, `archive days ${n}`);
  await page.click(`${T("archive-day")}[data-day="2026-11-21"]`);
  await page.waitForSelector(T("prompt-text"));
  assert((await page.textContent(T("prompt-text"))).includes("A landlocked country"), "archive day prompts");
  await context.close();
});

test("rules explain the formula and retries", async () => {
  const { page, context } = await open();
  await page.click(T("open-rules"));
  const txt = await page.textContent(T("rules"));
  assert(/log10/.test(txt) && /3 tries/.test(txt), "rules content");
  await context.close();
});

test("player text and Claude's text are never rendered as markup", async () => {
  const { page, context } = await open({ mock: { sample: { moa: { verdict: "accept", canonical: "<img src=x onerror=\"window.__xss2=1\">", reason: "<b>bold</b>" } } } });
  await startClassic(page);
  await answer(page, "<img src=x onerror=window.__xss=1>");
  await answer(page, "Moa");
  await page.waitForTimeout(300);
  const bad = await page.evaluate(() => !!(window.__xss || window.__xss2 || document.querySelector('[data-testid="feedback"] img, [data-testid="feedback"] b')));
  assert(!bad, "markup injected");
  await context.close();
});

test("works with no platform runtime at all", async () => {
  const { page, context } = await open({ mock: { noCaps: true } });
  await startClassic(page);
  await playAll(page);
  assert(await page.isVisible(T("total-score")), "results without runtime");
  await context.close();
});

test("Enter submits and then advances", async () => {
  const { page, context } = await open();
  await startClassic(page);
  assert(await answer(page, "Penguin") === "accept", "accept");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector('[data-testid="prompt-index"]')?.textContent.replace(/\s/g, "").startsWith("2/7"), null, { timeout: 3000 });
  assert(await page.evaluate(() => document.activeElement?.dataset?.testid === "answer-input"), "input focused on next prompt");
  await context.close();
});

test("on a 360x740 phone the prompt, timer and input fit the first screen", async () => {
  const { page, context } = await open({ viewport: { width: 360, height: 740 } });
  await startClassic(page);
  for (const id of ["prompt-text", "timer", "answer-input", "submit-answer"]) {
    const b = await page.locator(T(id)).boundingBox();
    assert(b && b.y >= 0 && b.y + b.height <= 740 && b.x >= 0 && b.x + b.width <= 361, `${id} off screen: ${JSON.stringify(b)}`);
  }
  const sw = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(sw[0] <= sw[1] + 1, "no sideways scroll during play");
  await context.close();
});

test("text reads in both system colour schemes", async () => {
  for (const theme of ["dark", "light"]) {
    const { page, context } = await open({ theme });
    const ratio = await page.evaluate(() => {
      const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const L = (c) => 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      const cs = getComputedStyle(document.body);
      const a = L(rgb(cs.color)), b = L(rgb(cs.backgroundColor));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    assert(ratio >= 7, `${theme}: body text contrast ${ratio.toFixed(1)}:1`);
    await context.close();
  }
});

test("no serious accessibility violations on home and play", async () => {
  const { page, context } = await open();
  const run = async () => page.evaluate(async (src) => { if (!window.axe) { eval(src); } const r = await window.axe.run(document, { resultTypes: ["violations"] }); return r.violations.filter(v => ["serious", "critical"].includes(v.impact)).map(v => `${v.id}: ${v.nodes.length}`); }, AXE);
  const home = await run();
  await startClassic(page);
  const play = await run();
  assert(!home.length && !play.length, `axe: home ${home.join("; ")} | play ${play.join("; ")}`);
  await context.close();
});

test("the ranked clock keeps running while you are away", async () => {
  const { page, context } = await open();
  await startClassic(page);
  const t1 = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  await page.click(T("leave-dive"));
  await page.waitForSelector(T("start-classic"), { timeout: 5000 });
  await page.waitForTimeout(4200);
  await startClassic(page);
  const t2 = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  assert(t1 - t2 >= 3, `clock paused while away: ${t1} -> ${t2}`);
  await context.close();
});

test("a reload does not stop the clock", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Chicago" });
  const { page } = await open({ ctx: context });
  await startClassic(page);
  await page.waitForTimeout(800);
  const t1 = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  await page.reload();
  await page.waitForSelector(T("start-classic"), { timeout: 10000 });
  await page.waitForTimeout(3000);
  await startClassic(page);
  const t2 = Number((await page.textContent(T("timer"))).match(/\d+/)?.[0]);
  assert(t1 - t2 >= 2, `clock paused across reload: ${t1} -> ${t2}`);
  await context.close();
});

test("a slow Claude check cannot freeze the clock for long, and costs no try", async () => {
  const { page, context } = await open({ mock: { sampleDelayMs: 60000 } });
  await startClassic(page);
  await page.fill(T("answer-input"), "Takahe");
  await page.press(T("answer-input"), "Enter");
  await page.waitForSelector(`${T("feedback")}[data-verdict="checking"]`, { timeout: 3000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="feedback"]')?.dataset.verdict !== "checking", null, { timeout: 19000 });
  const v = await page.getAttribute(T("feedback"), "data-verdict");
  assert(v === "pending" || v === "timeout", `after the cap the check gives up: ${v}`);
  if (v === "pending") assert((await page.textContent(T("attempts-left"))).includes("3"), "an unchecked answer costs no try");
  await context.close();
});

test("an answer Claude could not check costs no try", async () => {
  const { page, context } = await open({ mock: { sampleMode: "rate_limited" } });
  await startClassic(page);
  assert(await answer(page, "Moa") === "pending", "pending");
  assert((await page.textContent(T("attempts-left"))).includes("3"), "still 3 tries");
  await context.close();
});

test("appeals say honestly where they went", async () => {
  const off = await open({ mock: { noCaps: true } });
  await startClassic(off.page);
  await answer(off.page, "Moa");
  await off.page.click(T("appeal-button"));
  await off.page.waitForSelector(T("appeal-sent"), { timeout: 5000 });
  assert(/this device/i.test(await off.page.textContent(T("appeal-sent"))), "offline appeal says it stayed on this device");
  await off.context.close();
  const on = await open({ mock: { sampleMode: "not_granted" } });
  await startClassic(on.page);
  await answer(on.page, "Moa");
  await on.page.click(T("appeal-button"));
  await on.page.waitForSelector(T("appeal-sent"), { timeout: 5000 });
  assert(!/this device/i.test(await on.page.textContent(T("appeal-sent"))), "synced appeal says it was sent");
  await on.context.close();
});

test("standing is honest when the game cannot know it", async () => {
  const { page, context } = await open({ mock: { noCaps: true } });
  await startClassic(page);
  await playAll(page);
  const t = await page.textContent(T("percentile"));
  assert(!/first/i.test(t), `claims first player without data: "${t}"`);
  assert(/unavailable|sign in|can.t|cannot|not available/i.test(t), `should say standing is unavailable: "${t}"`);
  await context.close();
});

test("the share text links to the game", async () => {
  const { page, context } = await open();
  await startClassic(page);
  await playAll(page);
  const share = await page.inputValue(T("share-text")).catch(() => page.textContent(T("share-text")));
  assert(share.includes("https://claude.ai/artifact/TESTGAME"), "share has the game link");
  await context.close();
});

test("after the last scheduled day the game says the season is over", async () => {
  const { page, context } = await open({ date: "2026-12-05T10:00:00-06:00", waitFor: '[data-testid="season-over"]' });
  assert(await page.isVisible(T("season-over")), "season-over notice");
  assert(!(await page.isVisible(T("start-classic")).catch(() => false)), "no ranked dive on a day with no prompts");
  assert(await page.isVisible(T("open-archive")), "archive still available");
  await context.close();
});

test("the owner can review and approve appeals", async () => {
  const seed = { "appeals/u-77": { items: [{ dayKey: "2026-11-23", promptId: "birds", typed: "Moa", note: "", at: "2026-11-23T15:00:00Z" }] } };
  const { page, context } = await open({ mock: { owner: true, seed } });
  await page.click(T("open-appeals"));
  await page.waitForSelector(T("appeal-item"), { timeout: 5000 });
  await page.click(T("approve-appeal"));
  await page.waitForFunction(() => !!window.__MOCK_STORE.get("config/overrides"), null, { timeout: 5000 });
  const ov = await page.evaluate(() => window.__MOCK_STORE.get("config/overrides"));
  assert(ov?.birds && Object.keys(ov.birds).some(k => k.includes("moa")), "override written for the approved answer");
  await context.close();
});

test("hostile appeals can't run script or pollute the owner's page", async () => {
  const x = "<img src=x onerror=\"window.__xss=1\"><script>window.__xss=2</script>";
  const seed = { "appeals/evil": { items: [
    { dayKey: "2026-11-23", promptId: "birds", typed: x, note: x, at: x },
    { dayKey: "2026-11-23", promptId: "__proto__", typed: "hidden", note: "", at: "" },
    { dayKey: "../../../etc", promptId: "birds", typed: "Moa", note: "", at: "" },
  ] } };
  const { page, context } = await open({ mock: { owner: true, seed } });
  await page.click(T("open-appeals"));
  await page.waitForSelector(T("appeal-item"), { timeout: 5000 });
  const items = await page.locator(T("appeal-item")).count();
  assert(items === 1, `only the well-formed appeal is listed, got ${items}`);
  await page.click(T("approve-appeal"));
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => ({ xss: window.__xss, imgs: document.querySelectorAll("#ap-list img, #ap-list script").length, hidden: ({}).hidden, text: document.querySelector('[data-testid="appeal-item"]').textContent }));
  assert(r.xss === undefined && r.imgs === 0, `script ran or markup was built: ${JSON.stringify(r)}`);
  assert(r.hidden === undefined, "Object.prototype was polluted");
  assert(r.text.includes("onerror"), "the appeal is shown as plain text");
  await context.close();
});

// ---------- the field ----------
const hud = (page) => page.textContent("#p-hud");
const pops = (page) => page.evaluate(() => [...document.querySelectorAll("#p-field .pop")].map(t => t.textContent));
async function waitPop(page, re) { await page.waitForFunction((src) => [...document.querySelectorAll("#p-field .pop")].some(t => new RegExp(src).test(t.textContent)), re.source, { timeout: 8000 }); }
async function fieldMode(page) { await page.waitForFunction(() => ["2d", "3d"].includes(document.querySelector("#p-field")?.dataset.mode), null, { timeout: 15000 }); return page.evaluate(() => document.querySelector("#p-field").dataset.mode); }
const spotName = (s) => s < 50 ? `own ${s}` : s === 50 ? "the 50" : `opp ${100 - s}`;
const NO_WEBGL = `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...r) { return /webgl/i.test(t) ? null : g.call(this, t, ...r); }; })();`;

test("the field runs in 3D with the engine served from the game itself", async () => {
  const { page, context } = await open({ viewport: { width: 1280, height: 800 } });
  const hosts = new Set(); page.on("request", (r) => hosts.add(new URL(r.url()).host));
  await startClassic(page);
  assert(await fieldMode(page) === "3d", "WebGL is available here, so the field should be 3D");
  assert(await page.locator("#p-field canvas.f3-canvas").count() === 1, "one WebGL canvas");
  assert([...hosts].every(h => h.startsWith("127.0.0.1")), `no outside requests: ${[...hosts]}`);
  await context.close();
});

test("every prompt is a play: a rare answer gains a quarter yard per point", async () => {
  const { page, context } = await open({ viewport: { width: 1280, height: 800 } });
  await startClassic(page);
  await fieldMode(page);
  await page.waitForFunction(() => /Play 1\/7/.test(document.querySelector("#p-hud")?.textContent ?? ""));
  assert(/Ball on own 25/i.test(await hud(page)), `drive starts at own 25: ${await hud(page)}`);
  assert(await answer(page, "Kakapo") === "accept", "Kakapo accepted");
  const pts = await points(page);
  await waitPop(page, /\+\d+ YDS/);
  const gain = Number((await pops(page)).find(t => /YDS/.test(t)).match(/\d+/)[0]);
  assert(gain === Math.max(1, Math.round(pts * 0.25)), `${pts} points should gain ${Math.round(pts * 0.25)} yards, got ${gain}`);
  await next(page);
  await page.waitForFunction(() => /Play 2\/7/.test(document.querySelector("#p-hud")?.textContent ?? ""));
  assert(new RegExp(`Ball on ${spotName(25 + gain)}`, "i").test(await hud(page)), `ball moved to ${spotName(25 + gain)}: ${await hud(page)}`);
  await context.close();
});

test("three misses get you sacked and cost yards", async () => {
  const { page, context } = await open({ viewport: { width: 1280, height: 800 } });
  await startClassic(page);
  await fieldMode(page);
  for (const w of ["Sparrow", "Iron Man"]) {
    assert(await answer(page, w) === "reject", `${w} rejected`);
    await waitPop(page, /COVERED/);
  }
  assert(await answer(page, "Plastic") === "out", "third miss ends the play");
  await waitPop(page, /SACK -7/);
  await next(page);
  await page.waitForFunction(() => /Play 2\/7/.test(document.querySelector("#p-hud")?.textContent ?? ""));
  const h = await hud(page);
  assert(/Ball on own 18/i.test(h) && /Sacks 1/i.test(h), `sack moves the ball back 7: ${h}`);
  await context.close();
});

test("a touchdown ends the game: you keep what you earned and the rest are skipped", async () => {
  const { page, context } = await open({ viewport: { width: 1280, height: 800 } });
  await startClassic(page);
  await fieldMode(page);
  const words = ["Kakapo", "Andorra", "Hafnium", "Koto"];
  let total = 0;
  for (let i = 0; i < 4; i++) {
    assert(await answer(page, words[i]) === "accept", `${words[i]} accepted`);
    total += await points(page);
    const label = (await page.textContent(T("next-prompt"))).trim();
    if (i < 3) { assert(label === "Next play", `play ${i + 1} continues (${label})`); await next(page); }
    else assert(label === "See your drive", `the touchdown ends the game (${label})`);
  }
  await page.waitForFunction(() => /TOUCHDOWN/.test(document.querySelector("#p-field .big")?.textContent ?? ""), null, { timeout: 8000 });
  await next(page);
  await page.waitForSelector(T("results"), { state: "visible" });
  assert(await page.textContent("#r-drive") === "Touchdown in 4 plays: 75 yards, 0 sacks.", `drive line: ${await page.textContent("#r-drive")}`);
  const shown = Number((await page.textContent("#r-total")).trim());
  assert(shown === total, `score is what was earned: ${shown} vs ${total}`);
  const share = await page.evaluate(() => window.__lastShare ?? document.querySelector("#r-share")?.textContent ?? "");
  assert(/🏈/.test(share) && !/⬛/.test(share), `share grid ends with a football and has no misses: ${share}`);
  const skipped = await page.evaluate(() => [...document.querySelectorAll("#r-review *")].filter(e => e.children.length === 0 && /^Not played\. The touchdown ended the game\.$/.test(e.textContent.trim())).length);
  assert(skipped === 3, `three skipped plays in the review, got ${skipped}`);
  await context.close();
});

test("the results sum up a drive that falls short", async () => {
  const { page, context } = await open({ viewport: { width: 1280, height: 800 } });
  await startClassic(page);
  await playAll(page);
  const d = await page.textContent("#r-drive");
  assert(/^Drive stopped at (own \d+|the 50|opp \d+) after 7 plays: \d+ yards, 0 sacks\.$/.test(d), `drive line: "${d}"`);
  await context.close();
});

test("reduced motion holds the 3D field still", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "America/Chicago", locale: "en-US", reducedMotion: "reduce" });
  const { page, context } = await open({ ctx });
  await startClassic(page);
  assert(await fieldMode(page) === "3d", "3D field");
  await page.waitForTimeout(800);
  const a = await page.locator("#p-field canvas").screenshot();
  await page.waitForTimeout(900);
  const b = await page.locator("#p-field canvas").screenshot();
  assert(a.equals(b), "the field kept moving under reduced motion");
  await context.close();
});

test("without WebGL the 2D field takes over and still plays", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: "America/Chicago", locale: "en-US" });
  await ctx.addInitScript(NO_WEBGL);
  const { page, context } = await open({ ctx });
  await startClassic(page);
  assert(await fieldMode(page) === "2d", "falls back to 2D");
  const sprites = await page.locator("#p-field .pl").count();
  assert(sprites === 16, `the 2D formation is on the field (${sprites})`);
  assert(await answer(page, "Kakapo") === "accept", "Kakapo accepted");
  await waitPop(page, /\+\d+ YDS/);
  await context.close();
});

test("a runtime that never answers does not block the game", async () => {
  const { page, context } = await open({ mock: { hang: true }, waitMs: 15000 });
  await startClassic(page);
  assert(await answer(page, "Penguin") === "accept", "playable without a responsive runtime");
  await context.close();
});

test("no third-party requests and no page errors", async () => {
  assert(foreign.size === 0, `requests to ${[...foreign].join(", ")}`);
  assert(pageErrors.length === 0, `page errors: ${pageErrors.slice(0, 3).join(" | ")}`);
});

// ---------- run ----------
const results = [];
for (const t of tests) {
  if (only && !t.name.includes(only)) continue;
  const t0 = Date.now();
  try { await t.fn(); results.push({ name: t.name, ok: true, ms: Date.now() - t0 }); }
  catch (e) { results.push({ name: t.name, ok: false, ms: Date.now() - t0, error: String(e.message ?? e).slice(0, 300) }); }
}
await browser.close(); server.close();
const passed = results.filter(r => r.ok).length;
if (asJson) console.log(JSON.stringify({ candidate: cand, passed, total: results.length, results }, null, 1));
else {
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : "\n      " + r.error}`);
  console.log(`\n${passed}/${results.length} passed`);
}
fs.rmSync(site, { recursive: true, force: true });
process.exit(passed === results.length ? 0 : 1);
