// Converts one standard content pool into this engine's pool format.
// Usage: node prepare.mjs <in.json> <out.json> --set <open|semi|closed> --prompt "<text>" --rules "<text>"
// Deterministic and offline. Keeps every input entry, alias and reject. Cross-prompt data
// (word lists, first names, exploit blockers) lives in shared.json and is used by the engine
// at runtime, so nothing here depends on which other prompts are loaded on a given day.
import fs from "node:fs";
import { baseNorm } from "./engine.mjs";

const args = process.argv.slice(2);
const [inPath, outPath] = args;
const flag = (k, d = "") => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] ?? d : d; };
const set = flag("--set", "open");
const prompt = flag("--prompt", "");
const rules = flag("--rules", "");
const form = flag("--form", "");
const src = JSON.parse(fs.readFileSync(inPath, "utf8"));

// ---- entries, rejects, unsure (nothing dropped)
const entries = (src.entries || []).map((e) => ({ id: e.id, name: e.name, aliases: [...(e.aliases || [])].filter((a) => typeof a === "string"), fam: e.fam }));
const rejects = (src.rejects || []).map((r) => (typeof r === "string" ? { name: r } : { name: r.name, ...(r.note ? { note: r.note } : {}) })).filter((r) => r.name);
const unsure = (src.unsure || []).map((u) => (typeof u === "string" ? { name: u, note: "contested answer" } : { name: u.name, note: u.note || "contested answer" })).filter((u) => u.name);

// shared word lists: a bare form must not be an everyday word or a first name ("Music (Matisse)" stays as is)
const SHARED = (() => { try { return JSON.parse(fs.readFileSync(new URL("./shared.json", import.meta.url), "utf8")); } catch { return {}; } })();
const decodeList = (str) => {
  if (typeof str !== "string") return [];
  if (!SHARED.fc) return str.split(" ");
  const out = []; let prev = "";
  for (const tok of str.split(" ")) { if (!tok) continue; prev = prev.slice(0, parseInt(tok[0], 36)) + tok.slice(1); out.push(prev); }
  return out;
};
const realWord = new Set([SHARED.common, SHARED.block, SHARED.names].flatMap(decodeList));
// a bare form of a disambiguated name ("Iberia (Caucasus)" -> "Iberia") only when it is unique in the pool
const owners = new Map();
const own = (s, who) => { const k = baseNorm(s); if (!k) return; if (!owners.has(k)) owners.set(k, new Set()); owners.get(k).add(who); };
for (const e of entries) for (const s of [e.name, ...e.aliases]) own(s, e.id);
for (const r of rejects) own(r.name, "#reject");
for (const u of unsure) own(u.name, "#unsure");
for (const e of entries) {
  for (const s of [e.name, ...e.aliases]) {
    if (!/[([]/.test(s)) continue;
    const bare = s.replace(/\s*[([][^)\]]*[)\]]\s*/g, " ").trim();
    const k = baseNorm(bare);
    if (!k || k.length < 3) continue;
    if (realWord.has(k.replace(/ /g, ""))) continue;
    const o = owners.get(k);
    if (o && !(o.size === 1 && o.has(e.id))) continue;
    // the bare form must not be shared with any other entry's disambiguated names
    const clash = entries.some((x) => x.id !== e.id && [x.name, ...x.aliases].some((t) => baseNorm(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " ")) === k));
    if (clash) continue;
    if (!e.aliases.some((a) => baseNorm(a) === k) && baseNorm(e.name) !== k) e.aliases.push(bare);
    own(bare, e.id);
  }
}

// ---- category words from the prompt text: "A type of cheese" -> cheese, "A capital city in Africa" -> capital city
const STOPS = new Set(["a", "an", "the", "some", "any", "one", "famous", "well", "known", "real", "kind", "type", "sort", "form", "species", "variety", "name", "named", "thing", "something", "someone", "word", "popular", "common", "major", "modern", "classic", "traditional", "big", "large", "small"]);
const BREAK = new Set(["in", "on", "at", "of", "from", "that", "which", "who", "whose", "where", "with", "without", "by", "for", "to", "played", "used", "found", "made", "can", "cant", "t", "is", "are", "was", "were", "has", "have", "you", "your", "and", "or", "than", "over", "under", "since", "before", "after", "about", "into", "as", "won", "s"]);
let ptoks = baseNorm(prompt.replace(/\b(a |an )?(type|kind|sort|species|variety|breed|style|form|piece) of\b/gi, " ")).split(" ").filter(Boolean);
while (ptoks.length && STOPS.has(ptoks[0])) ptoks.shift();
const head = [];
for (const t of ptoks) { if (BREAK.has(t)) break; if (!STOPS.has(t)) head.push(t); }
const cat = new Set();
if (head.length) {
  cat.add(head.join(" "));
  for (const w of head) if (w.length >= 3) cat.add(w);
  if (head.length >= 2) cat.add(head.slice(-2).join(" "));
}
for (const c of [...cat]) { if (!c.endsWith("s")) cat.add(c + "s"); }
const catList = [...cat].filter((c) => c.length >= 3);
const prefix = [], suffix = [];
for (const c of catList) { prefix.push(`the ${c}`, c, `a ${c}`, `the ${c} of`, `${c} of`); suffix.push(c, `the ${c}`); }

const config = {
  open: set !== "closed",
  set,
  ...(form ? { form } : {}),
  prefix: [...prefix, "the"],
  suffix,
  mods: ["the", "a", "an", "my", "your", "big", "small", "little", "large", "giant", "mini", "old", "new", "classic", "traditional", "modern", "real", "true", "common", "wild", "fresh", "red", "black", "white", "green", "blue", "yellow", "brown"],
  badMods: ["fake", "toy-X", "plastic", "chocolate", "imitation", "faux", "pretend", "fictional", "cartoon", "no", "not", "non", "anti"],
  conflict: ["movie", "film", "song", "album", "band", "brand", "company", "team", "book", "novel", "game", "show", "series", "character", "person", "app"].filter((w) => !cat.has(w) && !cat.has(w + "s")),
  ctxNoise: [...new Set([...catList.flatMap((c) => c.split(" ")), "the", "a", "an", "of", "type", "kind"])],
};
if (config.badMods.includes("toy-X")) config.badMods = config.badMods.filter((m) => m !== "toy-X");

const out = { promptId: src.promptId, entries, rejects, unsure, config, meta: { set, prompt, rules: rules.slice(0, 300), ...(form ? { form } : {}) } };
fs.writeFileSync(outPath, JSON.stringify(out));
const kb = fs.statSync(outPath).size / 1024;
if (kb > 400) { console.error(`prepared pool is ${kb.toFixed(0)} KB (> 400 KB)`); process.exit(1); }
