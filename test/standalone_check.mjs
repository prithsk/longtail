// Open the single-file build from disk, check the font and modules load, judge one answer.
// Usage: node standalone_check.mjs <file.html> <site_dir>
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import os from "node:os";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const [file, site] = process.argv.slice(2).map(p => path.resolve(p));
const html = fs.readFileSync(file, "utf8");
const h = (b) => crypto.createHash("sha256").update(b).digest("hex");
// the packed modules must be byte-identical to the site's
const map = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
for (const m of ["core.js", "engine.js"]) {
  const packed = Buffer.from(map["./" + m].split(",")[1], "base64");
  if (h(packed) !== h(fs.readFileSync(path.join(site, m)))) { console.log(`FAIL ${m} differs from the site build`); process.exit(1); }
}
const at = html.indexOf('id="lt-data"');
const dataBlock = html.slice(html.indexOf(">", at) + 1, html.indexOf("</script>", at));
if (dataBlock.includes("<")) { console.log("FAIL raw < inside the data block"); process.exit(1); }

const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 1100, height: 800 } });
const page = await ctx.newPage();
const errors = [], outside = [];
page.on("pageerror", e => errors.push(String(e)));
page.on("request", r => { if (!/^(file|data|blob):/.test(r.url())) outside.push(r.url()); });
await page.clock.setSystemTime(new Date("2026-11-24T10:00:00-06:00"));
await page.goto("file://" + file);
await page.waitForSelector('[data-testid="start-classic"]', { timeout: 15000 });
const font = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('20px "VT323"'); });
await page.click('[data-testid="start-classic"]');
await page.waitForSelector('[data-testid="answer-input"]', { state: "visible" });
const prompt = await page.textContent('[data-testid="prompt-text"]');
await page.waitForFunction(() => ["2d", "3d"].includes(document.querySelector("#p-field")?.dataset.mode), null, { timeout: 15000 });
const mode = await page.evaluate(() => document.querySelector("#p-field").dataset.mode);
await page.fill('[data-testid="answer-input"]', "zzqx not an answer");
await page.press('[data-testid="answer-input"]', "Enter");
await page.waitForFunction(() => { const f = document.querySelector('[data-testid="feedback"]'); return f && f.dataset.verdict && f.dataset.verdict !== "checking"; }, null, { timeout: 15000 });
const verdict = await page.getAttribute('[data-testid="feedback"]', "data-verdict");
await page.screenshot({ path: path.join(os.tmpdir(), "longtail-standalone.png") });
await b.close();
const ok = font && verdict === "reject" && mode === "3d" && !errors.length && !outside.length;
console.log(JSON.stringify({ font, mode, prompt, verdict, errors: errors.slice(0, 3), outside: outside.slice(0, 3) }));
console.log(ok ? "OK opens from disk, 3D field runs, font inlined, judging works, no outside requests" : "FAIL");
process.exit(ok ? 0 : 1);
