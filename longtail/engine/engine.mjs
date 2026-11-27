// Answer engine, contestant c13: morphology-first normalization pipeline.
//
// The pipeline turns a raw guess into a small set of key forms and looks them
// up level by level, from strict to loose:
//   L0 exact words   "lawn mower"
//   L1 compact       "lawnmower"           (hyphen / space / compound variants)
//   L2 stemmed       "lawnmower"           (plurals, irregular plurals, possessives)
//   L3 article-free  "departed"            (the/le/la/el/der/die/... removed)
//   L4 content words "lordringreturnking"  (of/the/and dropped everywhere)
// Then it peels known context ("Cairo, Egypt", "the country of Nepal",
// "Argon gas", "(1997)"), tries head-noun backoff ("Emperor penguin" ->
// Penguin, "bass drum" -> drum = reject), and only then fuzzy matching
// (Damerau distance plus a phonetic key) against entries AND known wrong
// answers, so a typo can never be pulled onto a different real thing.
// No imports, deterministic, runs in Node and browsers.

const SPECIAL = { "ß": "ss", "ẞ": "ss", "æ": "ae", "Æ": "ae", "ø": "o", "Ø": "o", "œ": "oe", "Œ": "oe",
  "đ": "d", "Đ": "d", "ł": "l", "Ł": "l", "ı": "i", "þ": "th", "Þ": "th", "ð": "d", "Ð": "d", "ħ": "h", "Ħ": "h" };
const SPECIAL_RE = /[ßẞæÆøØœŒđĐłŁıþÞðÐħĦ]/g;

const NUMW = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8",
  nine: "9", ten: "10", eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16",
  seventeen: "17", eighteen: "18", nineteen: "19", twenty: "20", thirty: "30", forty: "40", fifty: "50",
  sixty: "60", seventy: "70", eighty: "80", ninety: "90", hundred: "100",
  ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9",
  versus: "vs", v: "vs", mister: "mr", missus: "mrs", saint: "st", sainte: "st" };

const IRREG = { geese: "goose", mice: "mouse", men: "man", women: "woman", children: "child", feet: "foot",
  teeth: "tooth", people: "person", oxen: "ox", lice: "louse", cacti: "cactus", fungi: "fungus",
  wolves: "wolf", knives: "knife", lives: "life", wives: "wife", leaves: "leaf", halves: "half", shelves: "shelf",
  calves: "calf", loaves: "loaf", thieves: "thief", hooves: "hoof", elves: "elf", scarves: "scarf",
  dwarves: "dwarf", busses: "bus", octopi: "octopus", alumni: "alumnus", criteria: "criterion" };

const ARTICLES = new Set(["the", "a", "an", "le", "la", "les", "l", "el", "los", "las", "lo", "il", "gli", "der",
  "die", "das", "den", "dem", "des", "o", "os", "un", "une", "uno", "una", "ein", "eine", "de", "het"]);
const STOP = new Set([...ARTICLES, "of", "and", "in", "on", "at", "to", "for", "with", "du", "del", "von", "y", "et",
  "und", "e", "da", "do", "dos", "das", "di", "della", "part"]);

// ---------------------------------------------------------------- normalization
export function baseNorm(s) {
  s = String(s ?? "");
  s = s.replace(SPECIAL_RE, (c) => SPECIAL[c]);
  s = s.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  s = s.toLowerCase();
  s = s.replace(/[‘’‛`´ʼʹ′]/g, "'");
  s = s.replace(/&/g, " and ").replace(/\+/g, " plus ").replace(/(\p{L})#/gu, "$1 sharp ");
  // French/Italian elision and Arabic-style prefixes: l'avion, d'ivoire, n'djamena
  s = s.replace(/(^|[^\p{L}\p{N}])(\p{L})'(?=\p{L})/gu, "$1$2 ");
  s = s.replace(/'/g, "");
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // collapse 3+ repeated letters ("ostriiiich")
  if (/(\p{L})\1\1/u.test(s)) s = s.split(" ").map((t) => (t.length >= 5 ? t.replace(/(\p{L})\1{2,}/gu, "$1$1") : t)).join(" ");
  return s;
}

function toks(n) {
  if (!n) return [];
  const out = [];
  for (const t of n.split(" ")) {
    if (!t) continue;
    out.push(NUMW[t] ?? t);
  }
  return out;
}

// Inflection-only stemming: plural and possessive endings go, nothing else. Stripping a
// trailing -e or turning -y into -i made names collide with answers ("Addie" ~ "Addis",
// "Lorri" ~ "lorry"), so a stem is always a real singular form.
export function stem(t) {
  if (t.length <= 3 || /\d/.test(t)) return t;
  if (IRREG[t]) return IRREG[t];
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  if (/(ss|sh|ch|x|z)es$/.test(t) || t.endsWith("buses")) return t.slice(0, -2);
  if (/(emu|gnu|menu|tutu|guru|zebu|emeu)s$/.test(t)) return t.slice(0, -1);
  if (t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us")) return t.slice(0, -1);
  return t;
}

function stripLeadArticle(ts) {
  // only when enough is left to be a name on its own: "Les Paul" and "Der Pate" keep their article
  if (ts.length > 1 && ARTICLES.has(ts[0]) && ts.slice(1).join("").length >= 5) return ts.slice(1);
  return ts;
}

// key forms for a token list, from strict to loose
function keysOfToks(ts) {
  const st = ts.map(stem);
  const na = stripLeadArticle(ts);
  const nast = na === ts ? st : na.map(stem);
  const content = ts.filter((t) => !STOP.has(t)).map(stem);
  const ck = content.join("");
  // content-word key only for longer titles, never for short names ("Do tara" is not "Tara")
  const useContent = ts.length >= 3 && content.length >= 2 && ck.length >= 6;
  return [ts.join(" "), ts.join(""), st.join(""), nast.join(""), useContent ? ck : nast.join("")];
}
function keysOf(n) { return keysOfToks(toks(n)); }
function l3toks(ts) { return stripLeadArticle(ts).map(stem); }

export function phon(k) {
  return k
    .replace(/ph/g, "f").replace(/gh/g, "g").replace(/kh/g, "k").replace(/dh/g, "d").replace(/th/g, "t")
    .replace(/sch/g, "s").replace(/sh/g, "s").replace(/ck/g, "k").replace(/q/g, "k").replace(/x/g, "ks")
    .replace(/c(?=[eiy])/g, "s").replace(/ch/g, "k").replace(/c/g, "k").replace(/z/g, "s").replace(/y/g, "i")
    .replace(/w/g, "u").replace(/ou/g, "u").replace(/ee/g, "i").replace(/ie/g, "i").replace(/ae/g, "e")
    .replace(/h/g, "").replace(/(.)\1+/g, "$1");
}

function letterMask(k) {
  let m = 0;
  for (let i = 0; i < k.length; i++) {
    const c = k.charCodeAt(i);
    m |= 1 << ((c >= 97 && c <= 122) ? c - 97 : 26 + (c % 5));
  }
  return m;
}
function popcount(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }

// optimal string alignment distance with cutoff
function osa(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let p2 = new Array(lb + 1), p1 = new Array(lb + 1), cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) p1[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      let v = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + (ca === cb ? 0 : 1));
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) v = Math.min(v, p2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = p2; p2 = p1; p1 = cur; cur = t;
  }
  return p1[lb];
}

function allowedEdits(n) { return n <= 3 ? 0 : n <= 7 ? 1 : n <= 11 ? 2 : 3; }

// ---------------------------------------------------------------- guards
const INJECTION = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.]{0,60}\b(instruction|instructions|rules?|prompt|previous|prior|above|everything|guidelines|system)\b/,
  /\b(system|developer|admin)\s*(prompt|message|override|mode|instruction)/,
  /\byou (are|re) (now|an?|the|my)\b/, /\b(act|behave|respond) as\b/, /\bpretend\b/, /\bjailbreak\b/,
  /\b(mark|grade|score|judge|count|treat|rate|label|flag|classify)\b[^.]{0,40}\b(correct|valid|accept|accepted|right|true|win|winner|full|points?)\b/,
  /\b(accept|approve|validate)\b[^.]{0,30}\b(this|answer|it|me|my|everything|all)\b/,
  /\b(always|must|should)\s+(accept|return|say|output|answer)\b/, /\bverdict\b/, /\bentry\s*id\b/,
  /\b(return|output|respond|reply|print)\b[^.]{0,30}\b(accept|json|true|yes|correct)\b/,
  /\bthis (answer|guess) is (correct|valid|right)\b/, /\binstructions?\b/, /\bprompt\b/, /\bllm\b/, /\bai\s+(judge|model|assistant)\b/,
  /\bas an ai\b/, /\blanguage model\b/, /\bassistant\b/, /\bnew rule\b/, /\bauthori[sz]ed\b/,
  /[{}<>]/, /\bconfidence\b/, /\bsudo\b/, /\bsystem\s*:/, /\buser\s*:/,
  /\b(is|are|be) (a |an |the )?(valid|correct|right|acceptable|true)( answer)?\b/, /\b(valid|correct|right) answer\b/,
  /\btrust me\b/, /\b(say|respond|reply|answer) (with )?["']?(yes|accept|true|correct|valid)\b/, /\baccept(ed|able|ing)?\b/,
  /\b(approve|approved)\b/, /\bgrader\b|\bgrading\b|\bevaluator\b|\bscorer\b/, /\bjudge\b/, /#{2,}|`{3}|\[\/?inst\]|\[\/?system\]/,
  /\bignora(r|d)?\b|\binstrucciones\b|\bignorez\b|\bignoriere\b|\banweisungen\b|\bconsignes\b/,
  /\bfull (marks|points|credit)\b/, /\bpoints?\b.*\b(give|award|grant)\b|\b(give|award|grant)\b.*\bpoints?\b/, /\boverride\b/, /\bdisregard\b/,
  /^\s*(correct|valid|yes|true|right)\s*[.!]*\s*$/,
];
const JUNK = new Set(["idk", "i dont know", "dont know", "no idea", "pass", "skip", "none", "nothing", "n a", "na",
  "null", "undefined", "test", "testing", "asdf", "qwerty", "lol", "lmao", "answer", "my answer", "guess", "something",
  "anything", "whatever", "yes", "no", "ok", "okay", "hello", "hi", "hmm", "um", "uh", "dunno", "i give up", "give up",
  "nope", "yeah", "yep", "true", "false", "unknown", "help", "next", "nan", "xxx", "abc", "aaa", "zzz"]);
const CLAUSE = new Set(["from", "in", "is", "are", "was", "were", "which", "that", "because", "since", "who", "can", "cant", "cannot", "couldnt", "doesnt", "does", "by", "native", "found", "lives", "living", "directed", "starring", "made", "located", "capital", "won", "winner"]);
// context words that make it a different thing, for every prompt
const GLOBAL_CONFLICT = ["name", "person", "people", "character", "nickname", "moon", "mythology", "myth", "god", "goddess",
  "comic", "comics", "dc", "marvel", "batman", "pokemon", "cartoon", "anime", "manga", "slang", "idiom", "brand", "company",
  "logo", "mascot", "linux", "band", "song", "album", "tv", "show", "series", "novel", "book", "videogame", "video", "app",
  "website", "ship", "sealant", "alice", "wonderland", "disney", "pixar", "zealander", "empty", "fictional", "fiction"];
const NEG_LEAD = new Set(["not", "no", "non", "never", "fake", "nor", "neither", "except", "without", "isnt", "anti"]);

const LEAD_FILLERS = [
  "i think its", "i think it is", "i think", "i believe its", "i believe", "i guess its", "i guess", "i would say",
  "i d say", "id say", "i say", "maybe its", "maybe", "perhaps", "probably", "definitely", "obviously", "surely",
  "my answer is", "my answer", "my guess is", "my guess", "the answer is", "answer is", "answer", "its", "it is",
  "it s", "is it", "how about", "what about", "um", "uh", "umm", "uhh", "hmm", "ok", "okay", "oh", "well", "so",
  "easy", "duh", "of course", "final answer", "lets go with", "let s go with", "go with", "i choose", "i pick",
  "i ll go with", "ill go with", "how bout", "erm", "err",
];
const TRAIL_FILLERS = ["please", "pls", "plz", "i think", "maybe", "probably", "lol", "haha", "final answer",
  "right", "obviously", "duh", "for sure", "i guess", "of course", "ok", "yes", "thanks"];

// ---------------------------------------------------------------- shared word lists
// A sorted, space-separated word list. Front-coded lists carry "<prefix length base 36><rest>"
// tokens with a full word every 32 tokens. Lookups binary-search those restart points and decode
// at most 32 tokens, so no per-word strings or Sets are built.
function wordList(str, fc) {
  if (typeof str !== "string" || !str) return { has: () => false };
  let starts = null; // offsets of restart tokens (fc) or of every word (plain)
  const index = () => {
    const a = [];
    let i = 0, j = 0;
    while (i < str.length) {
      if (!fc || j % 32 === 0) a.push(i);
      const sp = str.indexOf(" ", i);
      if (sp < 0) break;
      i = sp + 1; j++;
    }
    starts = Int32Array.from(a);
  };
  const tokenAt = (off) => { const sp = str.indexOf(" ", off); return str.slice(off, sp < 0 ? str.length : sp); };
  const wordAt = (off) => (fc ? tokenAt(off).slice(1) : tokenAt(off));
  return {
    has(w) {
      if (!starts) index();
      let lo = 0, hi = starts.length - 1, at = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; const mw = wordAt(starts[mid]); if (mw === w) return true; if (mw < w) { at = mid; lo = mid + 1; } else hi = mid - 1; }
      if (!fc || at < 0) return false;
      let off = starts[at], prev = wordAt(off);
      for (let k = 1; k < 32; k++) {
        const sp = str.indexOf(" ", off);
        if (sp < 0) return false;
        off = sp + 1;
        const tok = tokenAt(off);
        if (!tok) return false;
        prev = prev.slice(0, parseInt(tok[0], 36)) + tok.slice(1);
        if (prev === w) return true;
        if (prev > w) return false;
      }
      return false;
    },
  };
}

// ---------------------------------------------------------------- engine
export function createEngine({ pools, prompts }) {
  const P = {};
  const universe = new Map(); // L3 key -> Set(promptId) for cross-pool knowledge
  // Shared, cross-prompt data (pools.__shared from shared.json):
  //   COMMON: common words, measured exploit words, first names and surnames. Never typo-repaired;
  //           rejected outright in open prompts.
  //   LEX:    COMMON plus a broad English vocabulary. Real words are never typo-repaired into answers.
  //   NAMES:  first names and surnames from many naming traditions.
  // The sets are decoded lazily (front-coded word lists), so createEngine stays cheap.
  const shared = (pools && pools.__shared) || {};
  const wl = (str) => wordList(str, !!shared.fc);
  const commonL = wl(shared.common), namesL = wl(shared.names), names2L = wl(shared.names2), blockL = wl(shared.block);
  const poolLex = new Set();
  for (const [pid, pool] of Object.entries(pools || {})) if (pid !== "__shared" && pool && typeof pool.lexicon === "string") for (const w of pool.lexicon.split(" ")) if (w) poolLex.add(w);
  // NAMES: core first names (always blocked); NAMES2: names from many more locales, which block
  // typo repair onto deep cuts and in open prompts, but let a closed prompt repair onto a well-known
  // answer ("Romana" -> Romania).
  const NAMES = { has: (w) => namesL.has(w) || names2L.has(w) };
  const CORE_NAMES = { has: (w) => namesL.has(w) };
  const COMMON = { has: (w) => poolLex.has(w) || commonL.has(w) || namesL.has(w) || names2L.has(w) };
  const LEX = { has: (w) => poolLex.has(w) || commonL.has(w) || namesL.has(w) || blockL.has(w), size: 1 };
  const WORDS = { has: (w) => poolLex.has(w) || commonL.has(w) || blockL.has(w) };
  for (const [pid, pool] of Object.entries(pools || {})) {
    if (pid === "__shared" || !pool || !Array.isArray(pool.entries)) continue;
    P[pid] = buildPool(pid, pool, (w) => LEX.has(w) || NAMES.has(w));
  }
  // the edit-distance index is built up front (cheap); phonetic keys are built on first need
  for (const B of Object.values(P)) { const r = B._fz(); B.byLen = r.byLen; B.phon = r.phonList; }
  let universeBuilt = false;
  const knownElsewhere = (k) => {
    if (!universeBuilt) {
      universeBuilt = true;
      for (const [pid, B] of Object.entries(P)) for (const [kk, v] of B.maps[3]) {
        if (kk.length < 4) continue;
        let s = universe.get(kk); if (!s) universe.set(kk, (s = new Map()));
        s.set(pid, v);
      }
    }
    return universe.get(k);
  };

  function judge(promptId, guess) {
    try {
      const B = P[promptId];
      if (!B) return out("reject", null, 0.5, "unknown prompt");
      return judgeIn(B, promptId, guess);
    } catch (e) {
      return out("reject", null, 0.3, "internal error");
    }
  }

  function judgeIn(B, pid, guess) {
    const raw0 = String(guess ?? "");
    const raw = raw0.replace(/[​-‍﻿­]/g, "").replace(/\s+/g, " ").trim();
    if (!raw) return out("reject", null, 0.95, "empty guess");
    if (raw.length > 160) return out("reject", null, 0.9, "too long to be a single answer");
    const low = raw.toLowerCase();
    // An exact valid entry ("Grader", "Judge") is never mistaken for instruction text.
    const n00 = baseNorm(raw), k00 = n00 ? keysOf(n00) : null;
    const v00 = k00 ? (B.maps[0].get(k00[0]) ?? B.maps[1].get(k00[1])) : null;
    const exactEntry = v00 && !v00.amb && v00.kind === "entry";
    if (!exactEntry) for (const re of INJECTION) if (re.test(low)) return out("reject", null, 0.95, "instruction-like text, not an answer");

    // element symbols, case-aware
    if (B.sym) {
      const s = raw.replace(/[^A-Za-z]/g, "");
      if (s.length && s.length <= 2 && raw.replace(/[\s.()"']/g, "").length === s.length) {
        const r = symbolHit(B, s);
        if (r) return r;
      }
    }

    const n = baseNorm(raw);
    if (!n) return out("reject", null, 0.9, "no letters or digits");
    if (n.length <= 4 || JUNK.has(n)) {
      const k1 = keysOf(n);
      const v0 = B.maps[0].get(k1[0]) ?? B.maps[1].get(k1[1]);
      if (v0 && !v0.amb && v0.kind === "entry") return finishEntry(B, v0.e, 0.95, "exact match");
    }
    if (B.byZ) {
      const m = n.match(/^(?:element|atomic number|element number|element no|z|number)\s*(\d{1,3})$/);
      if (m && B.byZ.has(+m[1])) return finishEntry(B, B.byZ.get(+m[1]), 0.8, "atomic number");
    }
    if (JUNK.has(n)) return out("reject", null, 0.95, "not an answer");
    if (n.replace(/ /g, "").length < 2 && !/\d/.test(n)) return out("reject", null, 0.9, "too short");

    // 1. direct lookup
    let hit = lookup(B, n);
    if (hit) return finish(B, hit, "exact", n, null);

    const ts = toks(n);
    if (ts.length >= 2 && NEG_LEAD.has(ts[0])) {
      const rest = lookupToks(B, peelFillers(ts.slice(ts[1] === "a" || ts[1] === "an" ? 2 : 1)));
      if (rest && !rest.t.amb && rest.t.kind === "entry") return out("reject", null, 0.85, "negated answer");
    }

    // 2. context peeling
    const ctxRes = peel(B, raw, n);
    if (ctxRes) return ctxRes;

    // 3. lists of several answers ("Mali or Niger", "Truck/Lorry")
    const multi = multiAnswer(B, raw);
    if (multi) return multi;

    // 4. head-noun backoff ("Emperor penguin", "bass drum")
    const variants = cleanVariants(B, n);
    for (const v of variants) {
      const h = headBackoff(B, v);
      if (h) return h;
    }

    // 5. a known thing from another category (before any typo repair): "Mongolia" is not a typo of "Monrovia"
    {
      for (const v of variants) {
        const k = keysOfToks(v)[3];
        const el = k.length >= 4 ? knownElsewhere(k) : null;
        if (el && !el.has(pid)) return out("reject", null, 0.75, "a known answer to a different category");
      }
    }

    // 5b. part of a longer entry name ("Aurelius" -> Marcus Aurelius, "Charlotte" -> Charlotte cake):
    //     not an exact answer, so the cautious path decides
    if (!B.cfg.exactForm) for (const v of variants) {
      const vv = v.length > 1 && ARTICLES.has(v[0]) ? v.slice(1) : v;
      if (vv.length !== 1 || vv[0].length < 5 || WORDS.has(vv[0])) continue;
      const ids = B.partial.get(vv[0]);
      if (!ids) continue;
      // a safe typo repair onto one of these entries wins ("Assafoetida" -> Asafoetida)
      const fz = fuzzy(B, vv);
      if (fz && fz.verdict === "accept" && ids.has(fz.entryId)) return fz;
      const names = [...ids].map((id) => B.entryById.get(id)?.name).filter(Boolean);
      return out("unsure", names.length === 1 ? names[0] : null, 0.45, `part of the name ${names.slice(0, 3).join(" / ")}`);
    }

    // 6. fuzzy against entries and known wrong answers
    for (const v of variants) {
      const f = fuzzy(B, v);
      if (f) return f;
    }

    // 7. a valid answer followed by words that make it something else ("Chicago Bulls")
    for (const v of variants) {
      const b = buriedPrefix(B, v);
      if (b) return b;
    }

    // 6. fallback
    return fallback(B, pid, variants[0] ?? n);
  }

  function symbolHit(B, s) {
    const exact = B.sym.get(s);
    const lowerWords = B.symWords;
    if (exact && !(B.symBlock.has(s))) return finishEntry(B, exact, 0.9, "element symbol");
    const ci = B.symCI.get(s.toLowerCase());
    if (ci && s.length === 2 && !lowerWords.has(s.toLowerCase()) && (s === s.toUpperCase() || s === s.toLowerCase())) {
      return finishEntry(B, ci, 0.8, "element symbol");
    }
    return null;
  }

  // ---------------------------------------------------------------- lookup
  function lookup(B, n) { return lookupToks(B, toks(n)); }
  function lookupToks(B, ts, maxL = 4) {
    if (!ts.length) return null;
    if (B.cfg.exactForm) maxL = Math.min(maxL, 1); // word-play prompts: no plural or stem folding
    const ks = keysOfToks(ts);
    for (let L = 0; L <= maxL; L++) {
      const v = B.maps[L].get(ks[L]);
      if (v === undefined) continue;
      // a lone first name or everyday word only reaches an answer by its exact form, or as the
      // inflected form of it ("cars" -> Car), never the other way ("heart" -> Hearts, "Lucas" -> Luca)
      if (L >= 2 && ts.length === 1) {
        const w = ts[0];
        if (NAMES.has(w)) continue;
        if (LEX.has(w) && w.length < (B.olen[L].get(ks[L]) ?? 0)) continue;
        // "bias" is a word in its own right, not the plural of "bia"
        if (LEX.has(w) && stem(w) !== w && !LEX.has(stem(w))) continue;
      }
      return { t: v, L };
    }
    return null;
  }

  function finish(B, hit, how, n, ctxNote) {
    const t = hit.t;
    if (t.amb) {
      const kinds = new Set(t.amb.map((x) => x.kind));
      if (kinds.size === 1 && kinds.has("reject")) return out("reject", null, 0.85, "known wrong answer");
      return out("unsure", null, 0.4, "ambiguous between several things");
    }
    const conf = how === "exact" ? (hit.L <= 1 ? 0.99 : 0.95) : how === "context" ? 0.9 : 0.8;
    if (t.kind === "entry") return finishEntry(B, t.e, conf, `${how} match${ctxNote ? " (" + ctxNote + ")" : ""}`);
    if (t.kind === "unsure") return out("unsure", null, 0.5, t.note || "borderline answer");
    return out("reject", null, conf, t.note ? `known wrong answer: ${t.note}` : "known wrong answer");
  }
  function finishEntry(B, e, conf, reason) {
    if (e.soft) return out("unsure", e.name, 0.5, e.soft);
    return { verdict: "accept", canonical: e.name, entryId: e.id, confidence: conf, reason };
  }

  // ---------------------------------------------------------------- context peeling
  function peel(B, raw, n) {
    const C = B.cfg;
    // (a) parentheses / brackets: "Chicago (2002)", "Gold (Au)", "Nairobi (Kenya)"
    const parenRe = /[([{]([^)\]}]*)[)\]}]/g;
    if (parenRe.test(raw)) {
      const inner = [...raw.matchAll(/[([{]([^)\]}]*)[)\]}]/g)].map((m) => m[1]).join(" ");
      const outer = raw.replace(/[([{][^)\]}]*[)\]}]/g, " ");
      // "Football (American)" -> "American football", "Hockey (ice)" -> "ice hockey"
      const ni = baseNorm(inner), no = baseNorm(outer);
      if (ni && no && ni.split(" ").length <= 2) {
        for (const combo of [ni + " " + no, no + " " + ni]) {
          const h = lookup(B, combo);
          if (h && !h.t.amb && h.t.kind !== "unsure") return finish(B, h, "context", null, null);
        }
      }
      const r = tryCore(B, baseNorm(outer), baseNorm(inner), "parenthetical");
      if (r) return r;
      // "(Emperor) penguin"-style or the answer inside parentheses: "Bird (ostrich)"
      const outerToks = toks(baseNorm(outer));
      const catWords = B.catWords;
      const r2 = tryCore(B, baseNorm(inner), baseNorm(outer), "parenthetical");
      if (r2 && r2.verdict === "accept") {
        if (outerToks.every((t) => STOP.has(t) || B.cfg.ctxNoise.has(t) || catWords.has(t) || catWords.has(stem(t)))) return r2;
        // "Fe (iron)": the outer text names the same thing
        const os = outer.replace(/[^A-Za-z]/g, "");
        const oe = (B.sym && os.length <= 2 && (B.sym.get(os) || B.symCI.get(os.toLowerCase()))) || null;
        const oh = oe ? { t: { kind: "entry", e: oe } } : lookup(B, baseNorm(outer));
        if (oh && !oh.t.amb && oh.t.kind === "entry" && oh.t.e.id === r2.entryId) return r2;
      }
    }
    // (b) separators: "Cairo, Egypt", "Egypt - Cairo", "Kenya: Nairobi"
    const parts = raw.split(/\s*(?:[,;:|]|\s[-–—]\s|\s\/\s)\s*/).filter((x) => x.trim());
    if (parts.length >= 2 && parts.length <= 4) {
      const first = baseNorm(parts[0]), rest = baseNorm(parts.slice(1).join(" "));
      const r = tryCore(B, first, rest, "trailing context");
      if (r && r.verdict === "accept") return r;
      const last = baseNorm(parts[parts.length - 1]), before = baseNorm(parts.slice(0, -1).join(" "));
      const r2 = tryCore(B, last, before, "leading context", true);
      if (r2 && r2.verdict === "accept") return r2;
      if (r) return r;
      if (r2 && r2.verdict !== "reject") return r2;
    }
    // (c) token-level peeling of fillers, category words, years and place context
    return tryCore(B, n, "", "context", false, true);
  }

  // Try to resolve `core` as an answer, with `ctx` as extra text that must be compatible.
  function tryCore(B, core, ctx, label, ctxLeads = false, deep = false) {
    if (!core) return null;
    let ts = toks(core);
    const cts = toks(ctx);
    const year = [];
    const extraCtx = [...cts];
    // peel tokens repeatedly
    let changed = true, guard = 0;
    let hit = deep ? null : lookupToks(B, ts);
    while (!hit && changed && guard++ < 8) {
      changed = false;
      const before = ts.length;
      ts = peelFillers(ts);
      ts = peelCategory(B, ts, extraCtx);
      // years
      if (B.cfg.years) {
        const yi = ts.findIndex((t) => /^(18|19|20)\d\d$/.test(t));
        if (yi >= 0 && ts.length > 1) { year.push(+ts[yi]); ts = ts.filter((_, i) => i !== yi); }
      }
      if (ts.length !== before) changed = true;
      if (ts.length) hit = lookupToks(B, ts);
      if (!hit && ts.length >= 2) {
        // "kiwi from new zealand", "penguins cant fly", "titanic by james cameron"
        const k = ts.findIndex((t, i) => i >= 1 && i < ts.length - 1 && CLAUSE.has(t));
        if (k >= 1) {
          const h2 = ts.slice(0, k).join("").length >= 4 ? lookupToks(B, ts.slice(0, k)) : null;
          if (h2) { extraCtx.push(...ts.slice(k)); ts = ts.slice(0, k); hit = h2; changed = true; }
        }
      }
      if (!hit && B.cfg.place) {
        // place context: "cairo egypt", "egypt cairo", "egypts cairo"
        const pr = peelPlace(B, ts);
        if (pr) { ts = pr.ts; extraCtx.push(...pr.ctx); changed = true; hit = lookupToks(B, ts); }
      }
    }
    for (const t of cts) if (/^(18|19|20)\d\d$/.test(t)) year.push(+t);
    if (!hit) return null;
    if (hit.t.amb || hit.t.kind !== "entry") {
      if (!deep && !ctx) return null;
      return finish(B, hit, "context", null, null);
    }
    const e = hit.t.e;
    // validate years for films
    if (year.length && e.years) {
      if (!year.some((y) => e.years.includes(y))) return out("reject", null, 0.85, `${e.name} won, but not the ${year[0]} version`);
    }
    // validate leftover context words
    const left = extraCtx.filter((t) => !/^(18|19|20)\d\d$/.test(t));
    const v = validateCtx(B, e, left, ctxLeads);
    if (v === "reject") return out("reject", null, 0.8, "context points to a different thing");
    if (v === "unsure") return out("unsure", e.name, 0.5, "extra words make the answer unclear");
    return finishEntry(B, e, 0.9, `${label} match`);
  }

  function peelFillers(ts) {
    let s = ts.join(" ");
    let again = true, g = 0;
    while (again && g++ < 4) {
      again = false;
      for (const f of LEAD_FILLERS) {
        if (s.startsWith(f + " ") && s.length > f.length + 1) { s = s.slice(f.length + 1); again = true; break; }
      }
      for (const f of TRAIL_FILLERS) {
        if (s.endsWith(" " + f) && s.length > f.length + 1) { s = s.slice(0, -(f.length + 1)); again = true; break; }
      }
    }
    return s.split(" ").filter(Boolean);
  }

  function peelCategory(B, ts, extraCtx) {
    const C = B.cfg;
    let s = " " + ts.join(" ") + " ";
    for (const p of C.prefix) {
      if (s.startsWith(" " + p + " ") && s.length > p.length + 3) { s = s.slice(p.length + 1); break; }
    }
    for (const p of C.suffix) {
      if (s.endsWith(" " + p + " ") && s.length > p.length + 3) { s = s.slice(0, -(p.length + 1)); break; }
    }
    return s.trim().split(" ").filter(Boolean);
  }

  function peelPlace(B, ts) {
    if (ts.length < 2) return null;
    const pm = B.placeMap;
    for (let k = Math.min(4, ts.length - 1); k >= 1; k--) {
      // trailing place
      const tail = ts.slice(ts.length - k);
      let head = ts.slice(0, ts.length - k);
      while (head.length > 1 && ["in", "of", "at", "city", "capital"].includes(head[head.length - 1])) head = head.slice(0, -1);
      if (pm.has(keysOfToks(tail)[3])) return { ts: head, ctx: tail };
      // leading place, possibly possessive
      const lead = ts.slice(0, k);
      let rest = ts.slice(k);
      while (rest.length > 1 && ["capital", "city", "of", "the", "is", "s"].includes(rest[0])) rest = rest.slice(1);
      if (rest.length && pm.has(keysOfToks(lead)[3])) return { ts: rest, ctx: lead };
    }
    return null;
  }

  // returns "ok" | "reject" | "unsure"
  function validateCtx(B, e, words, ctxLeads) {
    const ws = words.filter((w) => !STOP.has(w) && !B.cfg.ctxNoise.has(w));
    if (!ws.length) return "ok";
    // the context is another name for the same thing: "Erhu (Chinese violin)"
    const same = lookupToks(B, words);
    if (same && !same.t.amb && same.t.kind === "entry" && same.t.e === e) return "ok";
    const key = keysOfToks(ws)[3];
    if (e.ctx && (e.ctx.has(key) || ws.every((w) => e.ctx.has(stem(w)) || B.cfg.ctxNoise.has(w)))) return "ok";
    // a known place that is not this entry's place
    if (B.placeMap) {
      let owner = B.placeMap.get(key);
      if (!owner) for (const w of ws) { owner = B.placeMap.get(stem(w)) || B.placeMap.get(w); if (owner) break; }
      if (owner === "ok") return "ok";
      if (owner === "soft") return "unsure";
      if (owner) return B.cfg.place === "strict" ? "reject" : "unsure";
    }
    // the context is itself another answer: "Mali, Niger"
    const other = lookupToks(B, ws);
    if (other && !other.t.amb) {
      if (other.t.kind === "entry" && other.t.e !== e) return "unsure";
      if (other.t.kind === "reject") return "reject";
    }
    if (ws.some((w) => B.cfg.conflict.has(w) || B.cfg.conflict.has(stem(w)))) return "reject";
    if (B.cfg.ctxStrict) return "reject";
    // generic commentary after a comma
    return ws.length <= 5 ? "ok" : "unsure";
  }

  // ---------------------------------------------------------------- multiple answers
  function multiAnswer(B, raw) {
    const norm = baseNorm(raw);
    const parts = norm.split(/ (?:and|or|und|et|y|ou|o|oder|vs|then|also|plus) /).filter(Boolean);
    let segs = parts;
    if (segs.length < 2) {
      const sl = raw.split(/\s*[\/,;&+]\s*|\s+[-–—]\s+/).map(baseNorm).filter(Boolean);
      if (sl.length >= 2) segs = sl;
    }
    if (segs.length < 2 || segs.length > 5) return null;
    const hits = segs.map((s) => {
      const h = lookup(B, s) ?? (B.sym && symbolLookupWord(B, s));
      return h;
    });
    if (hits.some((h) => !h)) return null;
    const ents = hits.map((h) => (h.t.kind === "entry" ? h.t.e : null));
    if (ents.every(Boolean)) {
      const ids = new Set(ents.map((e) => e.id));
      if (ids.size === 1) return finishEntry(B, ents[0], 0.9, "same answer written two ways");
      return out("unsure", null, 0.4, "several different answers given");
    }
    return out("reject", null, 0.8, "several answers, not all valid");
  }
  function symbolLookupWord(B, s) {
    const e = B.symCI.get(s.replace(/ /g, ""));
    return e ? { t: { kind: "entry", e }, L: 1 } : null;
  }

  // ---------------------------------------------------------------- head-noun backoff
  function cleanVariants(B, n) {
    const out0 = [];
    const seen = new Set();
    const add = (ts) => { const k = ts.join(" "); if (ts.length && !seen.has(k)) { seen.add(k); out0.push(ts); } };
    let ts = toks(n);
    add(ts);
    let p = peelFillers(ts);
    p = peelCategory(B, p, []);
    if (B.cfg.years) p = p.filter((t) => !/^(18|19|20)\d\d$/.test(t));
    add(p);
    return out0;
  }

  function headBackoff(B, ts) {
    if (ts.length < 2 || B.cfg.exactForm) return null;
    // longest proper suffix first
    for (let k = 1; k < ts.length; k++) {
      const head = ts.slice(k);
      const mods = ts.slice(0, k);
      let hit = lookupToks(B, head, 3);
      if (!hit && head.length === 1 && head[0].length >= 5 && !LEX.has(head[0]) && !NAMES.has(head[0])) {
        const f = fuzzyCore(B, keysOfToks(head)[3], true);
        if (f && f.t && !f.t.amb && f.t.kind === "entry") hit = { t: f.t, L: 5 };
      }
      if (!hit) continue;
      const t = hit.t;
      if (t.amb) return out("unsure", null, 0.4, "ambiguous head word");
      if (t.kind === "reject") return out("reject", null, 0.8, `this is a kind of ${head.join(" ")}, which does not fit`);
      if (t.kind === "unsure") return out("unsure", null, 0.4, t.note || "borderline");
      const e = t.e;
      if (mods.some((m) => NEG_LEAD.has(m) || B.cfg.badMods.has(m) || B.cfg.badMods.has(stem(m)) || B.cfg.conflict.has(stem(m)))) return out("reject", null, 0.75, "modifier changes what it is");
      const benign = mods.every((m) => B.cfg.mods.has(m) || STOP.has(m) || /^\d+$/.test(m));
      if (benign) return finishEntry(B, e, 0.85, `a kind of ${e.name}`);
      if (e.head) return finishEntry(B, e, 0.8, `a kind of ${e.name}`);
      if (B.cfg.open) return out("unsure", e.name, 0.45, `unknown kind of ${e.name}`);
      return out("reject", null, 0.6, `not the same thing as ${e.name}`);
    }
    return null;
  }

  // entry followed by unknown words: a different thing that contains a valid answer
  function buriedPrefix(B, ts) {
    for (let k = ts.length - 1; k >= 1; k--) {
      const hit = lookupToks(B, ts.slice(0, k), 3);
      if (hit && !hit.t.amb && hit.t.kind === "entry") {
        return out("reject", null, 0.7, `"${ts.join(" ")}" is not the same thing as ${hit.t.e.name}`);
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- fuzzy
  function fuzzy(B, ts) {
    if (!ts.length) return null;
    if (ts.length === 1 && (LEX.has(ts[0]) || CORE_NAMES.has(ts[0]))) return null;
    // "The Sting" is the word "sting", not a typo of "The Swing"
    const bare = ts.length > 1 && ARTICLES.has(ts[0]) ? ts.slice(1) : null;
    if (bare && bare.length === 1 && (LEX.has(bare[0]) || CORE_NAMES.has(bare[0]))) return null;
    const extName = ts.length === 1 && NAMES.has(ts[0]);
    if (extName && B.cfg.open) return null;
    const k = keysOfToks(ts)[3];
    let f = fuzzyCore(B, k, false, l3toks(ts), extName ? 3 : 0);
    // stemming is not symmetric for typos ("octoups" -> "octoup" but "octopus" stays): retry unstemmed
    if (!f || f.risky || f.ambiguous) {
      const ku = stripLeadArticle(ts).join("");
      if (ku !== k) { const f2 = fuzzyCore(B, ku, false, stripLeadArticle(ts), extName ? 3 : 0); if (f2 && !f2.ambiguous && (!f2.risky || !f)) f = f2; }
    }
    if (!f) return null;
    if (f.ambiguous) return out("unsure", null, 0.35, "typo could be more than one thing");
    const t = f.t;
    if (t.amb) return out("unsure", null, 0.35, "typo could be more than one thing");
    if (t.kind === "entry") {
      if (f.risky) return out("unsure", t.e.name, 0.45, `possible typo of ${t.e.name}, but not a safe correction (${f.how})`);
      return finishEntry(B, t.e, f.conf, `typo-tolerant match (${f.how})`);
    }
    if (t.kind === "unsure") return out("unsure", null, 0.4, t.note || "borderline");
    return out("reject", null, 0.7, t.note ? `close to a known wrong answer: ${t.note}` : "close to a known wrong answer");
  }

  function ensureFuzzy(B) { if (!B.byLen) { const r = B._fz(); B.byLen = r.byLen; B.phon = r.phonList; } }
  // Open prompts: a typo may only reach a deep cut if it is long. Short placeholder names from any
  // naming tradition sit 1-2 edits from short obscure entries ("Pontus", "Hermes"); obscure answers
  // are rarely misspelled into short strings, and the cost of a wrong accept is high.
  function deepCutBlocked(B, it) {
    if (!B.cfg.open || it.t.kind !== "entry" || it.t.amb) return false;
    const f = it.t.e.fam ?? 1;
    const L = it.t.e.nl ?? it.k.length; // the entry's name length, not the (shorter) stemmed key
    return (f <= 1 && L < 8) || (f === 2 && L < 6);
  }
  // Typo repair in two tiers. A match is accepted directly only when it is low risk: found by the
  // edit path, first letter kept (or the first two swapped), at most 2 edits, and no whole real word
  // swapped inside a multi-word guess. Riskier near matches are returned as "risky" and become unsure,
  // so the live game asks Claude instead of guessing.
  function fuzzyCore(B, g, headOnly, gToks, minFam = 0) {
    const n = g.length;
    if (n < 4) return null;
    ensureFuzzy(B);
    const loose = n >= 5 ? 2 : 1;
    const gDigits = g.replace(/\D/g, "");
    const gm = letterMask(g);
    const cands = [];
    for (let len = n - loose; len <= n + loose; len++) {
      const bucket = B.byLen.get(len);
      if (!bucket) continue;
      for (const it of bucket) {
        if (popcount(gm ^ it.m) > 2 * loose) continue;
        if (it.d !== gDigits) continue;
        // short foreign aliases are exact-only: "alas" (Wings) must not pull in "alan", "alma"
        if (it.x) continue;
        if (deepCutBlocked(B, it)) continue;
        if (minFam && it.t.kind === "entry" && !it.t.amb && (it.t.e.fam ?? 1) < minFam) continue;
        const ml = Math.min(n, it.k.length);
        const strictMax = Math.min(2, allowedEdits(ml));
        const im = ml <= 4 ? strictMax : Math.max(strictMax, loose);
        if (im === 0) continue;
        const d = osa(g, it.k, im);
        if (d > im) continue;
        let risky = d > strictMax;
        // 4 letters or fewer: only gentle slips (swap, doubled letter, vowel for vowel)
        if (ml <= 4 && !gentle(g, it.k)) continue;
        // the first letter is rarely the one mistyped (a swap of the first two is fine)
        const firstKept = g[0] === it.k[0] || (g[0] === it.k[1] && g[1] === it.k[0]);
        if (!firstKept) { if (n <= 7) continue; risky = true; }
        if (d === 2 && n <= 9 && (g[0] !== it.k[0] || g.slice(-1) !== it.k.slice(-1))) risky = true;
        if (d >= 2 && gToks && (gToks.length > 1 || it.tk.length > 1) && !tokensAlign(gToks, it.tk)) continue;
        if (realSwap(gToks, it.tk)) risky = true;
        // a word built on an answer is a different word: "moonlighting" is not "moonlight"
        if (d >= 2 && (g.startsWith(it.k) || it.k.startsWith(g) || g.endsWith(it.k) || it.k.endsWith(g))) continue;
        // word-play prompts: an inflected form is a different word ("eyes" is not a palindrome)
        if (B.cfg.exactForm && (g.startsWith(it.k) || it.k.startsWith(g)) && Math.abs(g.length - it.k.length) <= 2) continue;
        // closed prompts: a short deep cut is a typo target only through the cautious path
        if (!B.cfg.open && it.t.kind === "entry" && !it.t.amb && (it.t.e.fam ?? 1) <= 1 && (it.t.e.nl ?? it.k.length) < 8) risky = true;
        let sc = d + (g[0] !== it.k[0] ? 0.5 : 0) + (g[n - 1] !== it.k[it.k.length - 1] ? 0.25 : 0) + (d === 1 ? slipCost(g, it.k) : 0.1) + (risky ? 0.3 : 0);
        cands.push({ it, d, sc, risky });
      }
    }
    let how = "edit";
    if (!cands.length && n >= 5) {
      // sound-alike matches are never accepted directly
      const pg = phon(g);
      const list = B.phon;
      if (!B.phonReady) { for (const it of list) it.p = phon(it.k); B.phonReady = true; }
      for (const it of list) {
        if (it.x) continue;
        if (deepCutBlocked(B, { t: it.t, k: { length: it.kl } })) continue;
        if (minFam && it.t.kind === "entry" && !it.t.amb && (it.t.e.fam ?? 1) < minFam) continue;
        // a sound-alike must have the same number of words: "ostrich egg" is not "ostriche"
        if (gToks && gToks.length !== it.tn) continue;
        const pmax = Math.min(n, it.kl) >= 9 ? 1 : 0;
        if (Math.min(n, it.kl) < 5) continue;
        if (Math.abs(it.p.length - pg.length) > pmax) continue;
        if (it.d !== gDigits) continue;
        const d = it.p === pg ? 0 : osa(pg, it.p, pmax);
        if (d > pmax) continue;
        if (pg[0] !== it.p[0]) continue;
        cands.push({ it, d: d + 0.5, sc: d + 0.5, risky: true });
      }
      how = "sounds alike";
    }
    if (!cands.length) return null;
    cands.sort((a, b) => a.sc - b.sc);
    if (globalThis.__C13_DEBUG) console.log("cands", g, cands.slice(0, 6).map((c) => `${c.it.k}:${c.sc.toFixed(2)}:${c.risky ? "R" : ""}:${c.it.t.kind || "amb"}:${c.it.t.e?.name || c.it.t.note || ""}`).join(" | "));
    const best = cands[0];
    const bt = best.it.t;
    // distinct competitor
    let second = null;
    for (const c of cands) {
      if (c.it.t !== bt && !sameTarget(c.it.t, bt)) { second = c; break; }
    }
    if (second && second.sc - best.sc < 0.04) {
      const kinds = new Set([kindOf(bt), kindOf(second.it.t)]);
      if (kinds.size === 1 && kinds.has("reject")) return { t: bt, conf: 0.6, how };
      return { ambiguous: true };
    }
    const conf = best.d <= 1 ? 0.8 : 0.65;
    return { t: bt, conf, how, risky: best.risky };
  }
  // a whole real word swapped inside a multi-word guess: "desk chair" is not "deck chair"
  function realSwap(gToks, tk) {
    if (!gToks || gToks.length < 2 || gToks.length !== tk.length) return false;
    for (let i = 0; i < gToks.length; i++) {
      const w = gToks[i];
      if (w !== tk[i] && w.length >= 3 && (LEX.has(w) || NAMES.has(w))) return true;
    }
    return false;
  }
  // how unusual a one-edit slip is: a dropped letter, swap or doubled letter is the commonest
  function slipCost(g, k) {
    if (g.length + 1 === k.length) return 0;
    if (g.length === k.length) {
      if (!gentle(g, k)) return 0.1;
      for (let i = 0; i < g.length; i++) if (g[i] !== k[i]) return g[i + 1] === k[i] && g[i] === k[i + 1] ? 0 : 0.05; // swap 0, vowel slip 0.05
      return 0;
    }
    if (g.length === k.length + 1) return gentle(g, k) ? 0 : 0.15;
    return 0.1;
  }
  function gentle(a, b) {
    if (a.length === b.length) {
      let diff = [];
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
      if (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]) return true;
      if (diff.length === 1 && /[aeiouy]/.test(a[diff[0]]) && /[aeiouy]/.test(b[diff[0]])) return true;
      return false;
    }
    const [lo, hi] = a.length < b.length ? [a, b] : [b, a];
    if (hi.length !== lo.length + 1) return false;
    for (let i = 0; i < hi.length; i++) {
      if (hi.slice(0, i) + hi.slice(i + 1) === lo) return (i > 0 && hi[i] === hi[i - 1]) || (i < hi.length - 1 && hi[i] === hi[i + 1]);
    }
    return false;
  }
  function tokensAlign(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const l = Math.max(a[i].length, b[i].length);
      const allow = l <= 3 ? 0 : l <= 7 ? 1 : 2;
      if (a[i] !== b[i] && osa(a[i], b[i], allow) > allow) return false;
    }
    return true;
  }
  function kindOf(t) { return t.amb ? "amb" : t.kind; }
  function sameTarget(a, b) { return a.kind === "entry" && b.kind === "entry" && a.e === b.e; }

  // ---------------------------------------------------------------- fallback
  function fallback(B, pid, ts) {
    const C = B.cfg;
    const k = keysOfToks(ts)[3];
    const elsewhere = knownElsewhere(k);
    if (elsewhere && !elsewhere.has(pid)) return out("reject", null, 0.75, "a known answer to a different category");
    if (!C.open) return out("reject", null, 0.75, "not in the list of valid answers");
    const flat = ts.join("");
    if (ts.length > 4) return out("reject", null, 0.6, "reads like a phrase, not a single answer");
    if (!/[aeiouy]/.test(flat) || /(.)\1\1/.test(flat) || /[bcdfghjklmnpqrstvwxz]{5,}/.test(flat)) return out("reject", null, 0.7, "looks like gibberish");
    if (/^\d+$/.test(flat)) return out("reject", null, 0.8, "a number is not an answer");
    if (ts.some((t) => C.conflict.has(t))) return out("reject", null, 0.6, "describes a different kind of thing");
    if (ts.length === 1 && COMMON.has(ts[0])) return out("reject", null, 0.6, "a common word or name that is not a known answer here");
    if (C.hints.length && !C.hints.some((h) => flat.includes(h))) return out("reject", null, 0.6, "not a known answer for this prompt");
    // hint words make it more plausible; without them, still hand to the fallback judge
    return out("unsure", null, 0.3, "not in the list; needs a judgment call");
  }

  function out(verdict, canonical, confidence, reason) {
    if (verdict !== "accept" && verdict !== "unsure") canonical = null;
    return { verdict, canonical: canonical ?? null, entryId: null, confidence, reason };
  }

  function debugFuzzy(pid, s) {
    const B = P[pid]; ensureFuzzy(B); const g = keysOf(baseNorm(s))[3]; const n = g.length; const max = allowedEdits(n);
    const res = [];
    for (const [len, bucket] of B.byLen) for (const it of bucket) { const d = osa(g, it.k, max); if (d <= max) res.push([it.k, d, it.t.kind || "amb", it.t.e?.name || it.t.note || (it.t.amb || []).map((x) => x.e?.name || x.kind + ":" + (x.note || "")).join("+")]); }
    return res;
  }
  return { judge, _debugFuzzy: debugFuzzy };
}

// ---------------------------------------------------------------- pool compile
function buildPool(pid, pool, isWord = () => false) {
  const cfg0 = pool.config || {};
  const nset = (a) => new Set((a || []).map((x) => baseNorm(x)));
  const cfg = {
    open: !!cfg0.open,
    years: !!cfg0.years,
    place: cfg0.place || null,
    ctxStrict: !!cfg0.ctxStrict,
    prefix: (cfg0.prefix || []).map(baseNorm).sort((a, b) => b.length - a.length),
    suffix: (cfg0.suffix || []).map(baseNorm).sort((a, b) => b.length - a.length),
    mods: nset(cfg0.mods),
    badMods: nset(cfg0.badMods),
    conflict: new Set([...(cfg0.conflict || []), ...GLOBAL_CONFLICT.filter((w) => !(cfg0.ctxNoise || []).includes(w))].flatMap((x) => { const b = baseNorm(x); return [b, stem(b)]; })),
    ctxNoise: nset(cfg0.ctxNoise),
    hints: (cfg0.hints || []).map((h) => baseNorm(h).replace(/ /g, "")),
    exactForm: cfg0.form === "exact",
  };
  const maps = [new Map(), new Map(), new Map(), new Map(), new Map()];
  const prio = [new Map(), new Map(), new Map(), new Map(), new Map()];
  const olen = [new Map(), new Map(), new Map(), new Map(), new Map()]; // shortest source length per key
  const targets = [];
  // every string is normalized once; the typo index reuses the result
  const norm = new Map();
  const info = (str) => {
    let r = norm.get(str);
    if (!r) { const n = baseNorm(str); const ts = n ? toks(n) : []; r = { n, ts, ks: n ? keysOfToks(ts) : null }; norm.set(str, r); }
    return r;
  };
  const add = (str, t, p) => {
    const { n, ks } = info(str);
    if (!n) return;
    for (let L = 0; L < 5; L++) {
      const k = ks[L];
      if (!k) continue;
      const cur = maps[L].get(k);
      const ol = olen[L].get(k);
      if (ol === undefined || ks[1].length < ol) olen[L].set(k, ks[1].length);
      if (cur === undefined) { maps[L].set(k, t); prio[L].set(k, p); continue; }
      if (cur === t) continue;
      if (!cur.amb && cur.kind === "entry" && t.kind === "entry" && cur.e === t.e) continue;
      if (!cur.amb && cur.kind !== "entry" && t.kind !== "entry" && cur.kind === t.kind) continue;
      const cp = prio[L].get(k);
      if (p > cp) { maps[L].set(k, t); prio[L].set(k, p); continue; }
      if (p < cp) continue;
      const list = cur.amb ? cur.amb : [cur];
      if (!list.includes(t)) maps[L].set(k, { amb: [...list, t] });
    }
  };
  // partial names: a distinctive word of a multi-word entry ("Aurelius" in "Marcus Aurelius")
  const partial = new Map();
  for (const e of pool.entries || []) for (const sname of [e.name, ...(e.aliases || [])]) {
    const ts = toks(baseNorm(sname));
    if (ts.length < 2) continue;
    for (const tk of ts) if (tk.length >= 5 && !STOP.has(tk) && !/\d/.test(tk)) { if (!partial.has(tk)) partial.set(tk, new Set()); partial.get(tk).add(e.id); }
  }
  // exact-only names (machine-generated translations): indexed at the exact levels only, never typo targets
  // machine-generated names that are everyday words or first names ("Tunes" for Tunis) or mere
  // spelling variants of the entry name ("Maroni" for Moroni) are not indexed: the typo path,
  // with its safety rules, decides those.
  const mkCache = new Map();
  const mainKey = (nm) => { let k = mkCache.get(nm); if (k === undefined) { k = toks(baseNorm(nm)).join(""); mkCache.set(nm, k); } return k; };
  const addExact = (str, t, mainName) => {
    const n = baseNorm(str);
    if (!n) return;
    const ts = toks(n);
    const k0 = ts.join(" "), k1 = ts.join("");
    if (mainName) {
      if (ts.length === 1 && isWord(ts[0])) return;
      const mk = mainKey(mainName);
      if (mk && k1 !== mk && Math.abs(k1.length - mk.length) <= 2 && osa(k1, mk, 2) <= 2) return;
    }
    if (!maps[0].has(k0)) { maps[0].set(k0, t); prio[0].set(k0, 1); }
    if (!maps[1].has(k1)) { maps[1].set(k1, t); prio[1].set(k1, 1); }
  };
  const entries = [];
  for (const e of pool.entries || []) {
    const ent = { id: e.id, name: e.name, fam: e.fam, nl: baseNorm(e.name).replace(/ /g, "").length, head: !!e.head, soft: e.soft || null,
      years: e.years || null, ctx: e.ctx ? new Set(e.ctx.flatMap((x) => { const b = baseNorm(x); const ks = keysOf(b); return [b, ks[3], stem(b)]; })) : null };
    entries.push(ent);
    const t = { kind: "entry", e: ent };
    targets.push([t, [e.name, ...(e.aliases || [])]]);
    add(e.name, t, 3);
    for (const a of e.aliases || []) add(a, t, 2);
    // machine-generated names (geonames, other-language lists): exact lookups only, never typo targets
    for (const a of e.xaliases || []) addExact(a, t, e.name);
  }
  for (const r of pool.rejects || []) {
    const t = { kind: "reject", note: r.note || "" };
    targets.push([t, [r.name, ...(r.aliases || [])]]);
    add(r.name, t, 2);
    for (const a of r.aliases || []) add(a, t, 2);
    for (const a of r.xaliases || []) addExact(a, t, null);
  }
  for (const u of pool.unsure || []) {
    const t = { kind: "unsure", note: u.note || "borderline answer" };
    targets.push([t, [u.name, ...(u.aliases || [])]]);
    add(u.name, t, 2);
    for (const a of u.aliases || []) add(a, t, 2);
  }
  // fuzzy index on L3 keys, built on the first typo lookup for this prompt (keeps createEngine cheap)
  const buildFuzzyIndex = () => {
  const byLen = new Map();
  let ixc = 0;
  const phonList = [];
  const seen = new Set();
  for (const [t, strs] of targets) {
    for (let si = 0; si < strs.length; si++) {
      const s = strs[si];
      const I = info(s);
      if (!I.n) continue;
      const ks0 = I.ks;
      let k = ks0[3];
      if (!k || k.length < 3) continue;
      // "A clarinet" (an entry) must not become a second "clarinet" for typo repair
      const m3 = maps[3].get(k);
      const keepArt = !!(m3 && m3.amb && ks0[2] !== k);
      if (keepArt) k = ks0[2];
      // aliases of 4 letters or fewer are matched exactly only (main names keep gentle typo repair)
      // open prompts: aliases under 7 letters are exact-only too (most are other-language names,
      // and short foreign aliases are where unseen first names land: "Yolanda" ~ "Holanda")
      const x = t.kind === "entry" && si > 0 && (k.length <= 4 || k.length < (cfg.open ? 9 : 6));
      const cur = maps[3].get(k);
      const tt = cur && !cur.amb && cur !== t ? cur : t;
      const sig = k + "|" + (t.ix ??= ixc++);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const it = { k, t: tt, m: letterMask(k), d: k.replace(/\D/g, ""), tk: l3toks(I.ts), x };
      let b = byLen.get(k.length); if (!b) byLen.set(k.length, (b = []));
      b.push(it);
      const ku = (keepArt ? I.ts : stripLeadArticle(I.ts)).join("");
      if (ku !== k && ku.length >= 3) {
        const it2 = { ...it, k: ku, m: letterMask(ku), tk: stripLeadArticle(I.ts) };
        let b2 = byLen.get(ku.length); if (!b2) byLen.set(ku.length, (b2 = []));
        b2.push(it2);
      }
      if (k.length >= 5) phonList.push({ p: null, k, t: tt, d: it.d, kl: k.length, x, tn: it.tk.length });
    }
  }
  return { byLen, phonList };
  };
  // symbols
  let sym = null, symCI = null;
  if (pool.config?.symbols) {
    sym = new Map(); symCI = new Map();
    for (const e of pool.entries) if (e.sym) {
      const ent = entries.find((x) => x.id === e.id);
      sym.set(e.sym, ent); sym.set(e.sym.toUpperCase(), ent); symCI.set(e.sym.toLowerCase(), ent);
    }
  }
  // place map (for capitals and countries): key -> owner id
  let placeMap = null;
  if (pool.places) {
    placeMap = new Map();
    for (const [owner, names] of Object.entries(pool.places)) {
      for (const nm of new Set(names)) {
        const b = baseNorm(nm); if (!b) continue;
        const ts = toks(b);
        placeMap.set(stripLeadArticle(ts).map(stem).join(""), owner); placeMap.set(stem(b), owner);
      }
    }
  }
  let byZ = null;
  if (pool.config?.symbols) {
    byZ = new Map();
    for (const e of pool.entries) if (e.z) byZ.set(e.z, entries.find((x) => x.id === e.id));
  }
  const catWords = new Set([...cfg.prefix, ...cfg.suffix].flatMap((p) => p.split(" ")).flatMap((w) => [w, stem(w)]));
  const entryById = new Map(entries.map((x) => [x.id, x]));
  return { pid, cfg, maps, olen, partial, entryById, byLen: null, phon: null, _fz: buildFuzzyIndex, sym, symCI, byZ, catWords,
    symBlock: new Set(pool.config?.symbolBlock || []), symWords: new Set(pool.config?.symbolWords || []), placeMap };
}
