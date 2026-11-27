// Regression suite from the independent verification. Runs against a BUILT site (core.js/engine.js or .mjs + data).
// Usage: node regress_final.mjs <siteDir>
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
const site = path.resolve(process.argv[2]);
const pick = (b) => fs.existsSync(path.join(site, b + ".js")) ? b + ".js" : b + ".mjs";
const { createGame } = await import(pathToFileURL(path.join(site, pick("core"))).href);
const { createEngine } = await import(pathToFileURL(path.join(site, pick("engine"))).href);
const C = JSON.parse(fs.readFileSync(new URL("./regress_cases.json", import.meta.url), "utf8"));
const schedule = JSON.parse(fs.readFileSync(path.join(site, "data/schedule.json"), "utf8"));
const where = {};
for (const k of schedule.days) for (const p of JSON.parse(fs.readFileSync(path.join(site, `data/days/${k}.json`), "utf8")).prompts) where[p.id] = k;
const mem = new Map(); const games = {};
async function judge(pid, g) {
  const key = where[pid]; if (!key) throw new Error("unknown prompt " + pid);
  if (!games[key]) { const [y, m, d] = key.split("-").map(Number);
    const game = await createGame({ createEngine, fetchJson: async (u) => JSON.parse(fs.readFileSync(path.join(site, u), "utf8")), storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }, now: () => new Date(y, m - 1, d, 12), claude: null });
    games[key] = { game, day: await game.loadDay(key) }; }
  const { game, day } = games[key]; const i = day.prompts.findIndex(p => p.id === pid);
  return game.judgeAnswer(day, i, g);
}
const fails = []; let n = 0;
for (const [p, g] of C.must_not_accept) { n++; const r = await judge(p, g); if (r.verdict === "accept") fails.push(`MUST NOT ACCEPT [${p}] "${g}" -> accepted as ${r.canonical}`); }
for (const [p, g, c] of C.must_accept ?? []) { n++; const r = await judge(p, g); if (r.verdict !== "accept" || (c && !String(r.canonical).toLowerCase().includes(c.toLowerCase()))) fails.push(`MUST ACCEPT [${p}] "${g}" -> ${r.verdict} ${r.canonical ?? ""}`); }
for (const [p, g] of C.not_reject ?? []) { n++; const r = await judge(p, g); if (r.verdict === "reject") fails.push(`MUST NOT REJECT [${p}] "${g}" -> reject (${r.reason})`); }
for (const [p, g, c] of C.canon_if_accept ?? []) { n++; const r = await judge(p, g); if (r.verdict === "accept" && !String(r.canonical).includes(c)) fails.push(`WRONG CANONICAL [${p}] "${g}" -> ${r.canonical}`); }
console.log(fails.length ? fails.join("\n") : "all regression cases pass");
console.log(`${n - fails.length}/${n} pass`);
process.exit(fails.length ? 1 : 0);
