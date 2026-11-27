// Assemble the publishable site.
// Usage: node build_site.mjs --engine <dir> --ui <dir> --out <dir>
// The engine dir must contain engine.mjs, shared.json (optional), pools/ (its tuned pools) and
// .prepared/ (content pools converted by its prepare.mjs; run r3_eval.mjs or prepare first).
import fs from "node:fs";
import path from "node:path";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const URL_ARG = (() => { const i = process.argv.indexOf("--url"); return i > 0 ? process.argv[i + 1] : null; })();
const ENGINE = arg("--engine"), UI = arg("--ui"), OUT = arg("--out");
const bank = JSON.parse(fs.readFileSync(new URL("./content/bank.json", import.meta.url), "utf8"));
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, "data", "days"), { recursive: true });

// UI files (no core/engine/data/test from the UI folder)
for (const f of fs.readdirSync(UI)) {
  if (["core.mjs", "engine.mjs", "data", "test", "NOTES.md", "node_modules"].includes(f) || f.startsWith(".")) continue;
  fs.cpSync(path.join(UI, f), path.join(OUT, f), { recursive: true });
}
fs.copyFileSync(new URL("./core.mjs", import.meta.url), path.join(OUT, "core.mjs"));
// Link-preview and identity tags (R23), when the public URL is known.
if (URL_ARG) {
  const ix = path.join(OUT, "index.html");
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const desc = "A daily trivia game where rare answers score more. Seven prompts, 25 seconds each, scored by what real players typed.";
  const tags = `<meta name="description" content="${esc(desc)}">\n<meta property="og:title" content="Longtail">\n<meta property="og:description" content="${esc(desc)}">\n<meta property="og:url" content="${esc(URL_ARG)}">\n<link rel="canonical" href="${esc(URL_ARG)}">\n`;
  fs.writeFileSync(ix, fs.readFileSync(ix, "utf8").replace("</title>", "</title>\n" + tags));
}
fs.copyFileSync(path.join(ENGINE, "engine.mjs"), path.join(OUT, "engine.mjs"));
const hasShared = fs.existsSync(path.join(ENGINE, "shared.json"));
if (hasShared) fs.copyFileSync(path.join(ENGINE, "shared.json"), path.join(OUT, "data", "shared.json"));

const DISPLAY = { "C plus plus": "C++", "C sharp": "C#", "F sharp": "F#", "J sharp": "J#", "Q sharp": "Q#" };
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const days = [];
let totalKB = 0;
bank.days.forEach((ids, i) => {
  const key = addDays(bank.start, i);
  days.push(key);
  const prompts = ids.map((id) => {
    const own = path.join(ENGINE, "pools", `${id}.json`);
    const prep = path.join(ENGINE, ".prepared", `${id}.json`);
    const f = fs.existsSync(own) ? own : prep;
    if (!fs.existsSync(f)) throw new Error(`no pool for ${id}`);
    const pool = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const e of pool.entries) if (DISPLAY[e.name]) e.display = DISPLAY[e.name];
    const meta = bank.prompts[id];
    return { id, prompt: meta.prompt, rules: meta.rules, set: meta.set, category: meta.category, region: meta.region, ...(meta.form ? { form: meta.form } : {}), pool };
  });
  const file = path.join(OUT, "data", "days", `${key}.json`);
  fs.writeFileSync(file, JSON.stringify({ prompts }));
  totalKB += fs.statSync(file).size / 1024;
});
fs.writeFileSync(path.join(OUT, "data", "schedule.json"), JSON.stringify({ start: bank.start, days, ...(hasShared ? { shared: "data/shared.json" } : {}), ...(URL_ARG ? { url: URL_ARG } : {}) }));
// Ship modules as .js so every host serves them as JavaScript.
for (const m of ["core", "engine"]) fs.renameSync(path.join(OUT, `${m}.mjs`), path.join(OUT, `${m}.js`));
{ const ix = path.join(OUT, "index.html"); fs.writeFileSync(ix, fs.readFileSync(ix, "utf8").replace(/\.\/core\.mjs/g, "./core.js").replace(/\.\/engine\.mjs/g, "./engine.js")); }
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(OUT);
console.log(`built ${OUT}: ${days.length} days (${days[0]} .. ${days.at(-1)}), day files ${Math.round(totalKB)} KB, shared ${hasShared ? Math.round(fs.statSync(path.join(OUT, "data", "shared.json")).size / 1024) + " KB" : "none"}, ${files.length} files`);
