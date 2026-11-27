// Blind spot-check: guesses written by someone who has NOT seen the pools, with the verdict they
// expect, run through the real game. Reports agreement and every disagreement.
// Usage: node spotcheck.mjs <site_dir> <guesses.json>
// guesses.json: { "<promptId>": [["guess", "accept" | "reject", "optional note"], ...], ... }
// A label changed after checking a disagreement keeps its note (start it with "adjudicated:"),
// and every such note is printed so a person can review it.
// Fails if any expected-reject guess is accepted (a false accept), or if fewer than 85% of the
// expected-accept guesses that the lists settle are accepted. "Couldn't check" (pending) goes
// to Claude live, so it counts toward neither.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const site = path.resolve(process.argv[2]);
const guesses = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const { createGame } = await import(pathToFileURL(path.join(site, "core.js")).href);
const { createEngine } = await import(pathToFileURL(path.join(site, "engine.js")).href);
const sched = JSON.parse(fs.readFileSync(path.join(site, "data/schedule.json"), "utf8"));
const fetchJson = async (u) => JSON.parse(fs.readFileSync(path.join(site, u), "utf8"));
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };

const where = {};
for (const k of sched.days.slice(-14)) {
  const f = path.join(site, "data/days", `${k}.json`);
  if (fs.existsSync(f)) for (const p of JSON.parse(fs.readFileSync(f, "utf8")).prompts) where[p.id] = k;
}
const games = {};
const falseAccepts = [], falseRejects = [], notes = [];
let acceptWanted = 0, acceptGot = 0, pending = 0, total = 0;
for (const [pid, list] of Object.entries(guesses)) {
  const key = where[pid];
  if (!key) { console.log(`unknown prompt ${pid}`); process.exit(1); }
  if (!games[key]) {
    const [y, m, d] = key.split("-").map(Number);
    const game = await createGame({ createEngine, fetchJson, storage, now: () => new Date(y, m - 1, d, 12), claude: null });
    games[key] = { game, day: await game.loadDay(key) };
  }
  const { game, day } = games[key];
  const i = day.prompts.findIndex((p) => p.id === pid);
  for (const [g, want, note] of list) {
    total++;
    if (typeof note === "string" && note.trim()) notes.push(`[${pid}] "${g}" -> ${want}: ${note.trim()}`);
    const r = await game.judgeAnswer(day, i, g);
    if (r.verdict === "pending" || r.verdict === "unsure") { pending++; continue; }
    if (want === "reject" && r.verdict === "accept") falseAccepts.push(`[${pid}] "${g}" accepted as ${r.canonical}`);
    if (want === "accept") { acceptWanted++; if (r.verdict === "accept") acceptGot++; else falseRejects.push(`[${pid}] "${g}" rejected (${r.reason ?? ""})`); }
  }
}
const rate = acceptWanted ? acceptGot / acceptWanted : 1;
console.log(`guesses=${total} pending=${pending} accept_rate=${(rate * 100).toFixed(1)}% false_accepts=${falseAccepts.length} false_rejects=${falseRejects.length}`);
for (const l of falseAccepts) console.log("FALSE ACCEPT " + l);
for (const l of falseRejects) console.log("FALSE REJECT " + l);
for (const l of notes) console.log("NOTE " + l);
const ok = falseAccepts.length === 0 && rate >= 0.85;
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
