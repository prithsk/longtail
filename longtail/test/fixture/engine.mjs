// Deterministic fixture engine for UI tests. Not the real engine.
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function dl(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1)); if (i > 1 && j > 1 && a[i-1] === b[j-2] && a[i-2] === b[j-1]) d[i][j] = Math.min(d[i][j], d[i-2][j-2] + 1); } return d[a.length][b.length]; }
const UNSURE = new Set(["takahe", "moa", "weka", "steamer duck", "unicycle"]);
export function createEngine({ pools }) {
  return { judge(pid, guess) {
    const g = norm(guess); const pool = pools[pid];
    if (!pool) return { verdict: "reject", canonical: null, entryId: null, confidence: 0, reason: "unknown prompt" };
    for (const e of pool.entries) if (norm(e.name) === g || (e.aliases || []).some(a => norm(a) === g)) return { verdict: "accept", canonical: e.name, entryId: e.id, confidence: 1, reason: "exact" };
    if (UNSURE.has(g)) return { verdict: "unsure", canonical: null, entryId: null, confidence: 0.3, reason: "not in list" };
    for (const e of pool.entries) if (g.length >= 5 && dl(norm(e.name), g) === 1) return { verdict: "accept", canonical: e.name, entryId: e.id, confidence: 0.8, reason: "typo" };
    return { verdict: "reject", canonical: null, entryId: null, confidence: 0.9, reason: "Not a valid answer." };
  } };
}
