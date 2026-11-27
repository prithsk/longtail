// Gate for new days in an assembled site: each listed day loads fast, its top answers are
// accepted with sane points, listed rejects and placeholder names are not accepted, object
// property names never pass, and the day file is well formed.
// Usage: node check_days.mjs <site_dir> <day1,day2,...>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const site = path.resolve(process.argv[2]);
const days = String(process.argv[3] ?? "").split(",").filter(Boolean);
if (!days.length) { console.error("usage: node check_days.mjs <site_dir> <day1,day2,...>"); process.exit(2); }
const { createGame } = await import(pathToFileURL(path.join(site, "core.js")).href);
const { createEngine } = await import(pathToFileURL(path.join(site, "engine.js")).href);
const fetchJson = async (u) => JSON.parse(fs.readFileSync(path.join(site, u), "utf8"));
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const EXPLOIT = ["James", "Mary", "Kevin", "Emma", "Tom", "Sarah", "idk", "pass", "asdf", "anything", "something", "dunno"];
const PROPS = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "prototype", "isPrototypeOf"];
const problems = [];
let checks = 0;
for (const key of days) {
  const file = path.join(site, "data", "days", `${key}.json`);
  if (!fs.existsSync(file)) { problems.push(`${key}: no day file`); continue; }
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  if (fs.statSync(file).size > 1.5 * 1048576) problems.push(`${key}: day file over 1.5 MB`);
  const ids = raw.prompts.map((p) => p.id);
  if (new Set(ids).size !== 7) problems.push(`${key}: needs 7 distinct prompt ids`);
  const [y, m, d] = key.split("-").map(Number);
  const game = await createGame({ createEngine, fetchJson, storage, now: () => new Date(y, m - 1, d, 12), claude: null });
  const t0 = performance.now();
  const day = await game.loadDay(key);
  const ms = performance.now() - t0;
  if (ms > 600) problems.push(`${key}: loadDay took ${ms.toFixed(0)} ms`);
  for (let i = 0; i < day.prompts.length; i++) {
    const p = day.prompts[i];
    const entries = p.pool?.entries ?? [];
    if (entries.length < (p.set === "closed" ? 3 : 40)) problems.push(`${key} ${p.id}: only ${entries.length} entries`);
    const fam5 = entries.filter((e) => e.fam === 5).length;
    if (fam5 < 1 || fam5 > 8) problems.push(`${key} ${p.id}: ${fam5} entries at fam 5 (want 1-8)`);
    for (const e of [...entries].sort((a, b) => b.fam - a.fam).slice(0, 5)) {
      checks++;
      const j = await game.judgeAnswer(day, i, e.name);
      if (j.verdict !== "accept") { problems.push(`${key} ${p.id}: top answer "${e.name}" -> ${j.verdict}`); continue; }
      const s = game.scoreAnswer(day, i, j);
      if (!(s.points >= 10 && s.points <= 100)) problems.push(`${key} ${p.id}: "${e.name}" scored ${s.points}`);
    }
    for (const r of (p.pool?.rejects ?? []).slice(0, 25)) {
      checks++;
      const name = typeof r === "string" ? r : r.name;
      const j = await game.judgeAnswer(day, i, name);
      if (j.verdict === "accept") problems.push(`${key} ${p.id}: listed reject "${name}" was accepted as ${j.canonical}`);
    }
    for (const w of [...EXPLOIT, ...PROPS]) {
      checks++;
      const j = await game.judgeAnswer(day, i, w);
      if (j.verdict === "accept" && !entries.some((e) => e.name.toLowerCase() === w.toLowerCase())) problems.push(`${key} ${p.id}: "${w}" was accepted as ${j.canonical}`);
    }
  }
}
if (problems.length) { console.log(problems.slice(0, 60).join("\n")); console.log(`FAIL ${problems.length} problem(s) in ${checks} checks`); process.exit(1); }
console.log(`OK ${days.length} day(s), ${checks} checks`);
