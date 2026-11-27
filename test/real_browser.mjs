import fs from "node:fs"; import path from "node:path"; import http from "node:http";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const site = path.resolve(process.argv[2]);
const MOCK = fs.readFileSync(new URL("./mock-claude.js", import.meta.url), "utf8");
const server = http.createServer((req, res) => { let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html"; const f = path.join(site, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".json": "application/json" }[path.extname(f)] ?? "application/octet-stream" }); fs.createReadStream(f).pipe(res); });
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
const errors = []; const log = [];
async function run(date, plan, label) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Chicago" });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(String(e))); page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
  await page.clock.setSystemTime(new Date(date));
  await page.addInitScript(`window.__MOCK = ${JSON.stringify({ sampleDelayMs: 300, sample: { "tonkori": { verdict: "accept", canonical: "Tonkori", reason: "Ainu zither" } } })};\n${MOCK}`);
  const t0 = Date.now(); await page.goto(base); await page.waitForSelector('[data-testid="start-classic"]', { timeout: 15000 }); log.push(`${label}: home ready in ${Date.now() - t0} ms, ${await page.textContent('[data-testid="day-label"]')}`);
  await page.click('[data-testid="start-classic"]'); await page.waitForSelector('[data-testid="answer-input"]');
  for (let k = 0; k < 7; k++) {
    const prompt = (await page.textContent('[data-testid="prompt-text"]')).trim();
    const key = Object.keys(plan).find(t => prompt.includes(t));
    if (!key) { errors.push(`no plan for prompt "${prompt}"`); break; }
    const steps = plan[key].map(x => x[0]); const want = plan[key].map(x => x[1]);
    const seen = [];
    for (const g of steps) {
      await page.waitForTimeout(450);
      if (await page.isDisabled('[data-testid="answer-input"]')) { seen.push(`(input closed: ${await page.getAttribute('[data-testid="feedback"]', "data-verdict")})`); break; }
      await page.fill('[data-testid="answer-input"]', g); await page.press('[data-testid="answer-input"]', "Enter");
      await page.waitForFunction(() => { const f = document.querySelector('[data-testid="feedback"]'); return f && f.dataset.verdict && !["checking", "idle"].includes(f.dataset.verdict); }, null, { timeout: 6000 }).catch(() => null);
      const v = await page.getAttribute('[data-testid="feedback"]', "data-verdict");
      const [m, pts] = await page.evaluate(() => [document.querySelector('[data-testid="matched-as"]')?.textContent ?? "", document.querySelector('[data-testid="points"]')?.textContent ?? ""]);
      const wi = steps.indexOf(g); if (want[wi] && !(want[wi] === v || (want[wi] === "accept" && v === "confirm"))) errors.push(`${label} "${prompt}": "${g}" expected ${want[wi]} got ${v}`);
      if (v === "confirm") { await page.click('[data-testid="keep-match"]').catch(() => {}); await page.waitForTimeout(300); }
      seen.push(`${g} -> ${v}${m ? " [" + m.trim().slice(0, 40) + "]" : ""}${v === "accept" ? " " + pts.trim().slice(0, 12) : ""}`);
      if (v === "accept") break;
    }
    log.push(`  ${prompt.slice(0, 46)}: ${seen.join(" | ")}`); console.log(log.at(-1));
    if (await page.isVisible('[data-testid="next-prompt"]')) await page.click('[data-testid="next-prompt"]', { timeout: 4000 }).catch(e => console.log("next click failed", String(e).slice(0, 120)));
    else console.log("  (no next button visible; verdict", await page.getAttribute('[data-testid="feedback"]', "data-verdict"), ")");
    await page.waitForTimeout(120);
  }
  if (await page.isVisible('[data-testid="results"]').catch(() => false)) log.push(`  results: total ${(await page.textContent('[data-testid="total-score"]')).trim()} | share: ${(await page.textContent('[data-testid="share-text"]')).trim().split("\n").slice(0, 2).join(" / ")}`);
  await ctx.close();
}
const A = "accept", R = "reject";
await run("2026-11-23T09:00:00-06:00", { "bird": [["James", R], ["Pengiun", A]], "landlocked": [["Nepal", A]], "Best Picture": [["La La Land", R], ["Moonlight", A]], "strings": [["Tonkori", A]], "element": [["Silicone", R], ["Gold", A]], "ball": [["Badminton", R], ["Korfball", A]], "wheels": [["Sled", R], ["Rickshaw", A]] }, "day 1");
await run("2026-11-30T09:00:00-06:00", { "US state": [["Texas", A]], "dessert": [["Tiramisu", A]], "flower": [["Rose", A]], "animated": [["Spirited Away", A]], "card game": [["Uno", A]], "programming": [["C++", A]], "organ": [["Liver", A]] }, "day 8");
await browser.close(); server.close();
console.log(log.join("\n")); console.log(errors.length ? "ERRORS:\n" + errors.slice(0, 20).join("\n") : "no page errors and every verdict as expected");
process.exit(errors.length ? 1 : 0);
