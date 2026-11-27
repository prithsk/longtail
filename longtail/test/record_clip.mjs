import { fileURLToPath } from "node:url";
// Deterministic 30 fps capture: the page clock is faked and stepped one frame at a time, so slow
// software rendering never drops frames. Writes JPEG frames per scene.
// Usage: node record_clip.mjs <ui_dir> <out_dir> [w] [h]
import { createRequire } from "node:module";
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const T = path.dirname(fileURLToPath(import.meta.url)), [dir, out, W = "1280", H = "720"] = process.argv.slice(2);
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const site = fs.mkdtempSync(path.join(os.tmpdir(), "clip-"));
fs.cpSync(dir, site, { recursive: true });
fs.copyFileSync(path.join(T, "..", "core.mjs"), path.join(site, "core.mjs"));
fs.copyFileSync(T + "/fixture/engine.mjs", path.join(site, "engine.mjs"));
fs.cpSync(T + "/fixture/data", path.join(site, "data"), { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html"; const f = path.join(site, p); if (!f.startsWith(site) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
const errors = [];
async function session() {
  const ctx = await b.newContext({ viewport: { width: +W, height: +H }, timezoneId: "America/Chicago" });
  await ctx.addInitScript({ content: fs.readFileSync(T + "/mock-claude.js", "utf8") });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(String(e)));
  await page.clock.install({ time: new Date("2026-11-23T10:00:00-06:00") });
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  // stop real time from leaking in: from here the clock only moves when a frame is stepped
  await page.clock.pauseAt(new Date("2026-11-23T10:00:05-06:00"));
  for (let i = 0; i < 60 && !(await page.isVisible('[data-testid="start-classic"]')); i++) await page.clock.runFor(100);
  return { ctx, page };
}
function scene(page, name) {
  const d = path.join(out, name); fs.mkdirSync(d, { recursive: true }); let n = 0;
  return {
    async film(ms) { for (let t = 0; t < ms; t += 1000 / 30) { await page.clock.runFor(1000 / 30); await page.screenshot({ path: path.join(d, String(n++).padStart(4, "0") + ".jpg"), type: "jpeg", quality: 92 }); } },
    async skip(ms) { await page.clock.runFor(ms); },
    get frames() { return n; },
  };
}
const answer = async (page, txt) => {
  for (let i = 0; i < 60 && !(await page.isEnabled('[data-testid="answer-input"]')); i++) await page.clock.runFor(100);
  if (!(await page.isEnabled('[data-testid="answer-input"]'))) {
    const st = await page.evaluate(() => ({ idx: document.querySelector('[data-testid="prompt-index"]')?.textContent, fb: document.querySelector('[data-testid="feedback"]')?.dataset.verdict, view: location.hash }));
    throw new Error(`input disabled before "${txt}": ${JSON.stringify(st)}`);
  }
  await page.fill('[data-testid="answer-input"]', txt); await page.press('[data-testid="answer-input"]', "Enter"); await page.clock.runFor(50);
};
const nextPlay = async (page) => { await page.click('[data-testid="next-prompt"]'); };
const summary = {};
{ // scene 1: hike, covered, deep completion; scene 2: the touchdown; scene 4: results
  const { ctx, page } = await session();
  await page.click('[data-testid="start-classic"]');
  for (let i = 0; i < 40 && !(await page.evaluate(() => document.querySelector("#p-field")?.dataset.mode)); i++) await page.clock.runFor(100);
  summary.mode = await page.evaluate(() => document.querySelector("#p-field")?.dataset.mode);
  const s1 = scene(page, "s1");
  await s1.film(2600);
  await answer(page, "Sparrow"); await s1.film(1500);
  await answer(page, "Kakapo"); await s1.film(3200);
  summary.s1 = s1.frames;
  // plays 2 and 3 happen off camera
  for (const w of ["Andorra", "Hafnium"]) { await nextPlay(page); await page.clock.runFor(1500); await answer(page, w); await page.clock.runFor(3000); }
  await nextPlay(page);
  const s2 = scene(page, "s2");
  await s2.film(1800);
  await answer(page, "Koto"); await s2.film(6500);
  summary.s2 = s2.frames;
  summary.button = (await page.textContent('[data-testid="next-prompt"]')).trim();
  await nextPlay(page);
  for (let i = 0; i < 40 && !(await page.isVisible('[data-testid="results"]')); i++) await page.clock.runFor(100);
  await page.clock.runFor(800);
  const s4 = scene(page, "s4");
  await s4.film(100);
  summary.drive = await page.textContent("#r-drive");
  await ctx.close();
}
{ // scene 3: three misses and a sack
  const { ctx, page } = await session();
  await page.click('[data-testid="start-classic"]');
  for (let i = 0; i < 40 && !(await page.evaluate(() => document.querySelector("#p-field")?.dataset.mode)); i++) await page.clock.runFor(100);
  const s3 = scene(page, "s3");
  await s3.film(1500);
  await answer(page, "Sparrow"); await s3.film(800);
  await answer(page, "Iron Man"); await s3.film(800);
  await answer(page, "Plastic"); await s3.film(2800);
  summary.s3 = s3.frames;
  await ctx.close();
}
console.log(JSON.stringify({ ...summary, errors }));
await b.close(); srv.close();
