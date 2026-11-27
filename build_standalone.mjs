// Pack a built site into one HTML file that opens straight from disk.
// Usage: node build_standalone.mjs <site_dir> <out.html>
// Modules go in an import map as data: URLs, day files in a JSON block (every "<" escaped),
// fonts inline as data: URLs, and a small fetch shim serves the JSON from memory.
import fs from "node:fs";
import path from "node:path";

const [siteArg, outArg] = process.argv.slice(2);
if (!siteArg || !outArg) { console.error("usage: node build_standalone.mjs <site_dir> <out.html>"); process.exit(2); }
const site = path.resolve(siteArg);
const read = (rel, enc = "utf8") => fs.readFileSync(path.join(site, rel), enc);
let html = read("index.html");

const b64 = (rel) => read(rel, null).toString("base64");
const importmap = { imports: {
  "./core.js": `data:text/javascript;base64,${b64("core.js")}`,
  "./engine.js": `data:text/javascript;base64,${b64("engine.js")}`,
} };
// the 3D engine is loaded on demand with import("./vendor/three-lite.js"); map it too
if (fs.existsSync(path.join(site, "vendor/three-lite.js"))) importmap.imports["./vendor/three-lite.js"] = `data:text/javascript;base64,${b64("vendor/three-lite.js")}`;

const data = {};
const schedule = JSON.parse(read("data/schedule.json"));
data["data/schedule.json"] = schedule;
data[schedule.shared ?? "data/shared.json"] = JSON.parse(read(schedule.shared ?? "data/shared.json"));
for (const d of schedule.days) data[`data/days/${d}.json`] = JSON.parse(read(`data/days/${d}.json`));
const dataJson = JSON.stringify(data).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16));

// fonts inline; the preload hint has nothing to fetch any more
html = html.replace(/<link rel="preload"[^>]*fonts\/[^>]*>\n?/g, "");
html = html.replace(/url\("fonts\/([a-z0-9-]+\.woff2)"\)/g, (_, f) => `url("data:font/woff2;base64,${b64("fonts/" + f)}")`);

const shim = `<script>{const D=JSON.parse(document.getElementById("lt-data").textContent);const F=window.fetch.bind(window);` +
  `window.fetch=(u,o)=>{const k=String(u).replace(/^.*?(data\\/)/,"data/");` +
  `if(k.startsWith("data/")&&Object.hasOwn(D,k))return Promise.resolve(new Response(JSON.stringify(D[k]),{status:200,headers:{"content-type":"application/json"}}));` +
  `return F(u,o);};}</script>`;

const firstModule = html.indexOf('<script type="module">');
if (firstModule < 0) throw new Error("no module script in index.html");
const inject = `<script type="importmap">${JSON.stringify(importmap)}</script>\n` +
  `<script id="lt-data" type="application/json">${dataJson}</script>\n${shim}\n`;
html = html.slice(0, firstModule) + inject + html.slice(firstModule);

if (/url\("fonts\//.test(html)) throw new Error("a font reference was not inlined");
fs.writeFileSync(path.resolve(outArg), html);
console.log(`wrote ${outArg}: ${(html.length / 1048576).toFixed(1)} MB, ${schedule.days.length} days`);
