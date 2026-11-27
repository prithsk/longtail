// Object property names typed as answers must never be accepted or crash the real engine.
// Usage: node engine_props.mjs <site_dir>
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
const site = path.resolve(process.argv[2]);
const { createEngine } = await import(pathToFileURL(path.join(site, "engine.js")).href);
const sched = JSON.parse(fs.readFileSync(path.join(site, "data/schedule.json"), "utf8"));
const shared = JSON.parse(fs.readFileSync(path.join(site, sched.shared ?? "data/shared.json"), "utf8"));
const words = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "prototype", "isPrototypeOf",
  "propertyIsEnumerable", "toLocaleString", "__defineGetter__", "__lookupSetter__", "Constructor", "proto", "length"];
let bad = 0, n = 0;
for (const day of sched.days) {
  const d = JSON.parse(fs.readFileSync(path.join(site, "data/days", day + ".json"), "utf8"));
  const pools = { __shared: shared }, prompts = {};
  for (const p of d.prompts) { pools[p.id] = p.pool; prompts[p.id] = { prompt: p.prompt, rules: p.rules }; }
  const eng = createEngine({ pools, prompts });
  for (const p of d.prompts) for (const w of words) {
    n++;
    let r; try { r = eng.judge(p.id, w); } catch (e) { bad++; console.log("CRASH", day, p.id, w, e.message); continue; }
    if (r?.verdict === "accept") { bad++; console.log("ACCEPT", day, p.id, w, JSON.stringify(r)); }
  }
}
console.log(bad ? `FAIL ${bad}/${n}` : `OK ${n} checks, none accepted, no crashes`);
process.exit(bad ? 1 : 0);
