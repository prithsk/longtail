// Validate one or more pool files against the week's prompts.
// Usage: node validate_pool.mjs [--week week.json] <file.json> [...]   (week.json in the current folder by default)
import fs from "node:fs";
const argv = process.argv.slice(2);
const wi = argv.indexOf("--week");
const weekPath = wi >= 0 ? argv[wi + 1] : "week.json";
const files = argv.filter((a, i) => !(wi >= 0 && (i === wi || i === wi + 1)));
const bank = JSON.parse(fs.readFileSync(weekPath, "utf8"));
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
let bad = 0;
for (const f of files) {
  const errs = [], warns = [];
  let p;
  try { p = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { console.log(`${f}: invalid JSON ${e.message}`); bad++; continue; }
  const id = f.split("/").pop().replace(/\.json$/, "");
  if (p.promptId !== id) errs.push(`promptId "${p.promptId}" must equal file name "${id}"`);
  if (!bank.prompts[id]) errs.push(`"${id}" is not a prompt in week.json`);
  if (!Array.isArray(p.entries) || !p.entries.length) errs.push("entries must be a non-empty array");
  const ids = new Set(), owner = new Map(), fams = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const e of p.entries ?? []) {
    if (!/^[a-z0-9_]+$/.test(e.id ?? "")) errs.push(`bad id "${e.id}"`);
    if (ids.has(e.id)) errs.push(`duplicate id ${e.id}`); ids.add(e.id);
    if (!e.name) errs.push(`${e.id}: missing name`);
    if (!Number.isInteger(e.fam) || e.fam < 1 || e.fam > 5) errs.push(`${e.id}: fam must be 1-5`); else fams[e.fam]++;
    if (e.aliases && !Array.isArray(e.aliases)) errs.push(`${e.id}: aliases must be an array`);
    for (const k of [e.name, ...(e.aliases ?? [])].map(norm).filter(Boolean)) {
      if (owner.has(k) && owner.get(k) !== e.id) errs.push(`"${k}" belongs to both ${owner.get(k)} and ${e.id}`);
      owner.set(k, e.id);
    }
  }
  for (const r of p.rejects ?? []) { const k = norm(r.name ?? r); if (owner.has(k)) errs.push(`reject "${r.name ?? r}" is also entry ${owner.get(k)}`); }
  for (const u of p.unsure ?? []) { const k = norm(u); if (owner.has(k)) warns.push(`unsure "${u}" is also entry ${owner.get(k)}`); }
  if (fams[5] > 8) warns.push(`${fams[5]} entries at fam 5; keep it to about 5`);
  const size = fs.statSync(f).size;
  if (size > 250 * 1024) errs.push(`file is ${(size / 1024).toFixed(0)} KB, max 250 KB`);
  if ((p.rejects ?? []).length < 20) warns.push(`only ${(p.rejects ?? []).length} rejects`);
  console.log(`${id}: ${p.entries?.length ?? 0} entries, ${(p.rejects ?? []).length} rejects, ${(p.unsure ?? []).length} unsure, fam ${JSON.stringify(fams)}, ${(size / 1024).toFixed(0)} KB`);
  for (const w of warns) console.log(`  warn: ${w}`);
  for (const e of errs.slice(0, 30)) console.log(`  ERROR: ${e}`);
  if (errs.length) bad++;
}
process.exit(bad ? 1 : 0);
