// Static security scan of a built site (or the standalone HTML).
// Usage: node security_static.mjs <site_dir_or_html> [...more]
// Fails on: HTML-injection sinks or eval in shipped code, secrets or test material,
// unexpected files, and outside URLs that load code or send data.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const SECRET = [/BEGIN [A-Z ]*PRIVATE KEY/, /sk-ant-[A-Za-z0-9_-]{10,}/, /ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /AKIA[0-9A-Z]{16}/, /xox[baprs]-[A-Za-z0-9-]{10,}/];
const SINK = [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML\s*\(/, /document\.write\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/, /\.srcdoc\s*=/, /setTimeout\s*\(\s*["'`]/, /setInterval\s*\(\s*["'`]/, /javascript:/i, /\.setAttribute\(\s*["']on/i];
const ALLOWED_FILES = /^(index\.html|core\.js|engine\.js|data\/schedule\.json|data\/shared\.json|data\/days\/\d{4}-\d{2}-\d{2}\.json|fonts\/[a-z0-9-]+\.woff2|fonts\/OFL\.txt|vendor\/three-lite\.js|vendor\/THREE-LICENSE\.txt)$/;
// third-party code ships only as a pinned, reviewed bundle: any change to it fails the scan
const PINNED = { "vendor/three-lite.js": "edfde54960b5cc136274641afd83d2953fe111ac9ae8e984b6b8aad01c22e703" };
const URL_OK = /^https:\/\/(claude\.ai\/artifact\/[A-Za-z0-9]+|scripts\.sil\.org\/OFL)\/?$/;

let problems = [];
const report = (where, msg) => problems.push(`${where}: ${msg}`);

function scanText(rel, text, isCode) {
  for (const re of SECRET) if (re.test(text)) report(rel, `secret or test material matches ${re}`);
  if (!isCode) return;
  // only scan executable code: JSON day files hold answer text, not code
  for (const re of SINK) { const m = text.match(re); if (m) report(rel, `sink ${JSON.stringify(m[0])}`); }
  for (const m of text.matchAll(/\b(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}[^\s"'`)<>]*/gi)) {
    const u = m[0];
    if (u.startsWith("//") && !/^\/\/[a-z]/i.test(u)) continue;
    if (/^https?:\/\/www\.w3\.org\//.test(u)) continue; // SVG namespace string
    if (!URL_OK.test(u)) report(rel, `outside URL ${u}`);
  }
}

for (const target of process.argv.slice(2)) {
  const abs = path.resolve(target);
  if (fs.statSync(abs).isFile()) { scanText(path.basename(abs), fs.readFileSync(abs, "utf8"), true); continue; }
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : files.push(p); } };
  walk(abs);
  for (const f of files) {
    const rel = path.relative(abs, f).split(path.sep).join("/");
    if (!ALLOWED_FILES.test(rel)) { report(rel, "unexpected file in the build"); continue; }
    if (rel.endsWith(".woff2")) continue;
    if (PINNED[rel]) {
      const h = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
      if (h !== PINNED[rel]) report(rel, `bundle hash ${h.slice(0, 16)} does not match the pinned ${PINNED[rel].slice(0, 16)}`);
      continue;
    }
    scanText(rel, fs.readFileSync(f, "utf8"), /\.(html|js)$/.test(rel));
  }
}

if (problems.length) { console.log(problems.slice(0, 40).join("\n")); console.log(`FAIL ${problems.length} problem(s)`); process.exit(1); }
console.log("OK no sinks, no secrets, no stray files, no outside URLs");
