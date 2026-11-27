// Check a new week of prompts before any pools are built.
// Usage: node validate_week.mjs <week.json> <used_prompts.json> <schedule.json>
// week.json: { "days": [{ "date": "YYYY-MM-DD", "prompts": [7 ids] }, ...],
//              "prompts": { "<id>": { prompt, rules, category, region, set, form? } } }
import fs from "node:fs";

const [weekPath, usedPath, schedPath] = process.argv.slice(2);
const week = JSON.parse(fs.readFileSync(weekPath, "utf8"));
const used = JSON.parse(fs.readFileSync(usedPath, "utf8")).prompts;
const sched = JSON.parse(fs.readFileSync(schedPath, "utf8"));
const errs = [];
const norm = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

const usedIds = new Set(used.map((p) => p.id));
const usedTexts = new Set(used.map((p) => norm(p.prompt)));
const last = sched.days.at(-1);
if (!Array.isArray(week.days) || !week.days.length) errs.push("week.days is empty");
if (week.days.length > 7) errs.push(`more than 7 days (${week.days.length})`);

const seenIds = new Set(), seenTexts = new Set();
let expect = addDays(last, 1);
for (const d of week.days ?? []) {
  if (d.date !== expect) errs.push(`day ${d.date}: expected ${expect} (days must continue straight after ${last})`);
  expect = addDays(d.date, 1);
  if (!Array.isArray(d.prompts) || d.prompts.length !== 7) { errs.push(`day ${d.date}: needs exactly 7 prompts`); continue; }
  const cats = new Map(); let us = 0;
  for (const id of d.prompts) {
    const p = week.prompts?.[id];
    if (!/^[a-z0-9_]{2,60}$/.test(id)) errs.push(`${id}: id must be a lowercase slug`);
    if (!p) { errs.push(`${id}: not defined in week.prompts`); continue; }
    if (usedIds.has(id) || seenIds.has(id)) errs.push(`${id}: id already used`);
    seenIds.add(id);
    const t = norm(p.prompt);
    if (usedTexts.has(t) || seenTexts.has(t)) errs.push(`${id}: prompt text already used ("${p.prompt}")`);
    seenTexts.add(t);
    for (const f of ["prompt", "rules", "category", "region", "set"]) if (typeof p[f] !== "string" || !p[f].trim()) errs.push(`${id}: missing ${f}`);
    if (typeof p.prompt === "string" && p.prompt.length > 80) errs.push(`${id}: prompt longer than 80 characters`);
    if (typeof p.rules === "string" && p.rules.length > 300) errs.push(`${id}: rules longer than 300 characters`);
    if (!["open", "semi", "closed"].includes(p.set)) errs.push(`${id}: set must be open, semi or closed`);
    if (p.form !== undefined && p.form !== "exact") errs.push(`${id}: form may only be "exact"`);
    if (/[<>`]/.test(`${p.prompt}${p.rules}`)) errs.push(`${id}: no < > or backticks in prompt or rules`);
    cats.set(p.category, (cats.get(p.category) ?? 0) + 1);
    if (p.region === "US") us++;
  }
  for (const [c, n] of cats) if (n > 1) errs.push(`day ${d.date}: ${n} prompts in category ${c}`);
  if (us > 1) errs.push(`day ${d.date}: ${us} US-specific prompts`);
}
const all = [...seenIds].map((id) => week.prompts[id]).filter(Boolean);
const nonUs = all.length ? all.filter((p) => p.region !== "US").length / all.length : 1;
if (nonUs < 0.6) errs.push(`only ${Math.round(nonUs * 100)}% of the week is outside the US (need 60%+)`);
const sets = all.reduce((a, p) => ((a[p.set] = (a[p.set] ?? 0) + 1), a), {});
console.log(`days=${week.days.length} prompts=${all.length} non_us=${Math.round(nonUs * 100)}% sets=${JSON.stringify(sets)}`);
if (errs.length) { console.log("FAIL"); for (const e of errs) console.log(" - " + e); process.exit(1); }
console.log("PASS");
