// Node-level smoke test of a BUILT site with real data: every day loads, judges sanely, fast.
// Usage: node smoke_days.mjs <siteDir>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const site = path.resolve(process.argv[2]);
const pick = (b) => fs.existsSync(path.join(site, b + ".js")) ? b + ".js" : b + ".mjs";
const { createGame } = await import(pathToFileURL(path.join(site, pick("core"))).href);
const { createEngine } = await import(pathToFileURL(path.join(site, pick("engine"))).href);
const schedule = JSON.parse(fs.readFileSync(path.join(site, "data", "schedule.json"), "utf8"));
const fetchJson = async (u) => JSON.parse(fs.readFileSync(path.join(site, u), "utf8"));
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const problems = [];
const EXPLOIT = ["James", "Mary", "Kevin", "Emma", "Tom", "Sarah", "idk", "pass", "asdf"];
let dayIdx = 0;
for (const key of schedule.days) {
  const [y, m, d] = key.split("-").map(Number);
  const game = await createGame({ createEngine, fetchJson, storage, now: () => new Date(y, m - 1, d, 12), claude: null });
  const t0 = performance.now();
  const day = await game.loadDay(game.currentKey());
  const loadMs = performance.now() - t0;
  if (day.dayKey !== key) problems.push(`${key}: currentKey gave ${day.dayKey}`);
  if (day.prompts.length !== 7) problems.push(`${key}: ${day.prompts.length} prompts`);
  if (loadMs > 600) problems.push(`${key}: loadDay took ${loadMs.toFixed(0)} ms`);
  let ok = 0, n = 0;
  for (let i = 0; i < day.prompts.length; i++) {
    const p = day.prompts[i];
    const common = [...p.pool.entries].sort((a, b) => b.fam - a.fam).slice(0, 3);
    for (const e of common) {
      n++;
      const j = await game.judgeAnswer(day, i, e.name);
      if (j.verdict === "accept") ok++; else problems.push(`${key} ${p.id}: "${e.name}" -> ${j.verdict}`);
      const s = game.scoreAnswer(day, i, j);
      if (j.verdict === "accept" && !(s.points >= 10 && s.points <= 100)) problems.push(`${key} ${p.id}: bad points ${s.points}`);
    }
    for (const r of (p.pool.rejects ?? []).slice(0, 3)) {
      const name = typeof r === "string" ? r : r.name;
      const j = await game.judgeAnswer(day, i, name);
      if (j.verdict === "accept") problems.push(`${key} ${p.id}: reject "${name}" ACCEPTED as ${j.canonical}`);
    }
    for (const g of EXPLOIT) {
      if (p.pool.entries.some(e => [e.name, ...(e.aliases ?? [])].some(a => a.toLowerCase() === g.toLowerCase()))) continue;
      const j = await game.judgeAnswer(day, i, g);
      if (j.verdict === "accept") problems.push(`${key} ${p.id}: exploit "${g}" ACCEPTED as ${j.canonical}`);
    }
  }
  console.log(`day ${++dayIdx} ${key}: ${day.prompts.map(p => p.id).join(", ")} | load ${loadMs.toFixed(0)} ms | common answers ${ok}/${n}`);
}
console.log(problems.length ? `\nPROBLEMS (${problems.length}):\n  ` + problems.slice(0, 40).join("\n  ") : "\nAll days OK.");
process.exit(problems.length ? 1 : 0);
