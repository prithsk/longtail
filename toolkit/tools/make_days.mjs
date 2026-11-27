// Turn a validated week and its content pools into day files inside an assembled site folder.
// Usage: node make_days.mjs --week week.json --pools <dir> --site <dir>
// The site folder holds the live game's core.js, engine.js, data/schedule.json, data/shared.json.
// prepare.mjs runs against the LIVE engine.js and shared.json (copied next to it first).
// Refuses to overwrite an existing day file or to leave a gap in the schedule.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? path.resolve(process.argv[i + 1]) : null; };
const WEEK = arg("--week"), POOLS = arg("--pools"), SITE = arg("--site");
if (!WEEK || !POOLS || !SITE) { console.error("usage: node make_days.mjs --week week.json --pools <dir> --site <dir>"); process.exit(2); }
const HERE = path.dirname(new URL(import.meta.url).pathname);
const week = JSON.parse(fs.readFileSync(WEEK, "utf8"));
const schedPath = path.join(SITE, "data", "schedule.json");
const sched = JSON.parse(fs.readFileSync(schedPath, "utf8"));
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// prepare.mjs imports ./engine.mjs and reads ./shared.json: use the live ones
fs.copyFileSync(path.join(SITE, "engine.js"), path.join(HERE, "engine.mjs"));
fs.copyFileSync(path.join(SITE, sched.shared ?? "data/shared.json"), path.join(HERE, "shared.json"));

const DISPLAY = { "C plus plus": "C++", "C sharp": "C#", "F sharp": "F#", "J sharp": "J#", "Q sharp": "Q#" };
const tmp = fs.mkdtempSync(path.join(path.dirname(WEEK), "prepared-"));
const made = [];
let expect = addDays(sched.days.at(-1), 1);
for (const d of week.days) {
  if (d.date !== expect) throw new Error(`day ${d.date} would leave a gap: expected ${expect}`);
  expect = addDays(d.date, 1);
  const out = path.join(SITE, "data", "days", `${d.date}.json`);
  if (fs.existsSync(out)) throw new Error(`${out} already exists; refusing to overwrite`);
  const prompts = d.prompts.map((id) => {
    const meta = week.prompts[id];
    const src = path.join(POOLS, `${id}.json`);
    if (!fs.existsSync(src)) throw new Error(`no pool file for ${id}`);
    const dst = path.join(tmp, `${id}.json`);
    execFileSync("node", [path.join(HERE, "prepare.mjs"), src, dst, "--set", meta.set, "--prompt", meta.prompt, "--rules", meta.rules, ...(meta.form ? ["--form", meta.form] : [])], { stdio: "pipe", timeout: 120000 });
    const pool = JSON.parse(fs.readFileSync(dst, "utf8"));
    for (const e of pool.entries) if (DISPLAY[e.name]) e.display = DISPLAY[e.name];
    return { id, prompt: meta.prompt, rules: meta.rules, set: meta.set, category: meta.category, region: meta.region, ...(meta.form ? { form: meta.form } : {}), pool };
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ prompts }));
  sched.days.push(d.date);
  made.push({ date: d.date, kb: Math.round(fs.statSync(out).size / 1024) });
}
fs.writeFileSync(schedPath, JSON.stringify(sched));
console.log(JSON.stringify({ made, scheduleEnds: sched.days.at(-1), files: [...made.map((m) => `data/days/${m.date}.json`), "data/schedule.json"] }));
