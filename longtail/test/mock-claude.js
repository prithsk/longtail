// In-browser mock of the artifact runtime (window.claude.use) for local tests.
// Mirrors the shapes in the runtime contract: db refs, user, sample(+json).
// Configure before page scripts run via window.__MOCK = { uid, owner, canWrite, seed, sample, sampleDelayMs, sampleMode, noCaps }.
(function () {
  const cfg = Object.assign({ uid: "me-0001", owner: false, canWrite: true, seed: {}, sample: {}, sampleDelayMs: 400, sampleMode: "ok", noCaps: false }, window.__MOCK || {});
  if (cfg.noCaps) return; // behave like a plain top-level copy with no window.claude
  if (cfg.hang) { window.claude = Object.freeze({ use: () => new Promise(() => {}) }); return; } // a runtime that never answers
  const store = new Map(Object.entries(cfg.seed || {}));
  const log = (window.__MOCK_LOG = { writes: [], sampleCalls: [] });
  const freeze = (o) => JSON.parse(JSON.stringify(o));
  const docSnap = (path) => {
    const v = store.get(path);
    return { id: path.split("/").pop(), exists: v !== undefined, data: () => (v === undefined ? undefined : freeze(v)), metadata: { fromCache: false, hasPendingWrites: false } };
  };
  function docRef(path) {
    if (path.split("/").length % 2 !== 0) throw new TypeError("document path needs an even number of segments");
    return {
      id: path.split("/").pop(), path,
      async get() { await tick(); return docSnap(path); },
      async set(data) { await tick(); if (!cfg.canWrite) throw { code: "invalid_argument", message: "no write" }; store.set(path, freeze(data)); log.writes.push({ path, data: freeze(data) }); },
      async update(data) { await tick(); if (!store.has(path)) throw { code: "invalid_argument", message: "missing" }; store.set(path, Object.assign(freeze(store.get(path)), freeze(data))); },
      async delete() { await tick(); store.delete(path); },
      onSnapshot(next) { setTimeout(() => next(docSnap(path)), 5); return () => {}; },
      collection(sub) { return collRef(`${path}/${sub}`); },
      async acquire() { return { acquired: true }; },
    };
  }
  function collRef(path) {
    if (path.split("/").length % 2 !== 1) throw new TypeError("collection path needs an odd number of segments");
    const list = () => [...store.keys()].filter(k => k.startsWith(path + "/") && k.split("/").length === path.split("/").length + 1).sort().map(docSnap);
    const q = {
      path,
      where() { return q; }, orderBy() { return q; }, limit() { return q; },
      async get() { await tick(); const docs = list(); return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } }; },
      onSnapshot(next) { setTimeout(() => { const docs = list(); next({ docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } }); }, 5); return () => {}; },
      doc(id) { return docRef(`${path}/${id ?? Math.random().toString(36).slice(2)}`); },
      async add(data) { const r = docRef(`${path}/${Math.random().toString(36).slice(2)}`); await r.set(data); return r; },
    };
    return q;
  }
  const tick = () => new Promise(r => setTimeout(r, 2));
  const db = Object.freeze({ doc: docRef, collection: collRef });
  const user = Object.freeze({
    async id() { return cfg.uid; }, async me() { return { id: cfg.uid, name: "" }; },
    async isOwner() { return !!cfg.owner; }, async canEdit() { return !!cfg.owner; }, async can() { return cfg.canWrite; },
    async profiles() { return {}; },
  });
  function norm(s) { return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
  async function answerFor(input, opts) {
    log.sampleCalls.push({ input: String(input).slice(0, 4000), opts: { modelTier: opts?.modelTier } });
    const all = [...String(input).matchAll(/<answer>([^<]*)<\/answer>/g)]; const m = all[all.length - 1];
    const g = m ? norm(m[1]) : "";
    await new Promise((res, rej) => {
      const t = setTimeout(res, cfg.sampleDelayMs);
      opts?.signal?.addEventListener?.("abort", () => { clearTimeout(t); rej({ code: "cancelled", message: "aborted" }); });
    });
    if (cfg.sampleMode === "rate_limited") throw { code: "rate_limited", message: "slow down" };
    if (cfg.sampleMode === "not_granted") throw { code: "not_granted", message: "declined" };
    const hit = cfg.sample[g];
    return hit ?? { verdict: "reject", canonical: null, reason: "Not a valid answer." };
  }
  const sample = async (input, opts) => { const v = await answerFor(input, opts); return { text: JSON.stringify(v), truncated: false, modelTierApplied: opts?.modelTier || "default" }; };
  sample.json = async (input, opts) => answerFor(input, opts);
  sample.limits = async () => ({ maxPromptBytes: 262144 });
  const caps = { db, user, sample: Object.freeze(sample) };
  window.claude = Object.freeze({ use: (name) => new Promise(r => setTimeout(() => r(caps[name] ?? null), 30)) });
  window.__MOCK_STORE = store;
})();
