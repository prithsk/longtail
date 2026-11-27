// Security tests for the game core: hostile data from other players must not change
// what this player sees beyond one honest vote per prompt, and must not touch Object.prototype.
import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.mjs";

const DAY = "2026-11-23";
function env({ plays = {}, appeals = {}, overrides } = {}) {
  const files = {
    "data/schedule.json": { start: DAY, days: [DAY, "2026-11-24"] },
    [`data/days/${DAY}.json`]: { prompts: [
      { id: "p1", prompt: "A bird that can't fly", rules: "r", pool: { entries: [
        { id: "penguin", name: "Penguin", aliases: [], fam: 5 }, { id: "kakapo", name: "Kakapo", aliases: [], fam: 1 }] } },
      { id: "p2", prompt: "A landlocked country", rules: "r", pool: { entries: [
        { id: "nepal", name: "Nepal", aliases: [], fam: 4 }] } },
    ] },
  };
  const store = new Map();
  for (const [k, v] of Object.entries(plays)) store.set(`plays/${k}`, v);
  for (const [k, v] of Object.entries(appeals)) store.set(`appeals/${k}`, v);
  if (overrides) store.set("config/overrides", overrides);
  const db = {
    doc: (p) => ({ async get() { const v = store.get(p); return { id: p.split("/").pop(), exists: v !== undefined, data: () => v }; }, async set(v) { store.set(p, JSON.parse(JSON.stringify(v))); } }),
    collection: (c) => ({ async get() { return { docs: [...store.keys()].filter(k => k.startsWith(c + "/") && k.split("/").length === 2).map(k => ({ id: k.split("/")[1], data: () => store.get(k) })) }; } }),
  };
  const caps = { db, user: { async id() { return "me"; }, async can() { return true; }, async isOwner() { return true; } }, sample: null };
  const mem = new Map();
  return { store, opts: {
    createEngine: () => ({ judge: (pid, g) => {
      const n = g.toLowerCase();
      if (n === "penguin") return { verdict: "accept", canonical: "Penguin", entryId: "penguin" };
      if (n === "kakapo") return { verdict: "accept", canonical: "Kakapo", entryId: "kakapo" };
      return { verdict: "reject", reason: "nope" };
    } }),
    fetchJson: async (u) => structuredClone(files[u]),
    storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) },
    now: () => new Date(2026, 10, 23, 12, 0),
    claude: { use: async (n) => caps[n] ?? null },
  } };
}
const run = (keys, prompts, score = 50) => ({ days: { [DAY]: { classic: { keys, prompts, score } } } });
const clean = () => { for (const k of Object.keys(Object.prototype)) delete Object.prototype[k]; };

test("one player counts once per prompt, however many times they repeat an answer", async () => {
  const plays = { honest1: run(["e:kakapo"], ["p1"]), honest2: run(["e:kakapo"], ["p1"]),
    stuffer: run(Array(5000).fill("e:kakapo"), Array(5000).fill("p1")) };
  const g = await core.createGame(env({ plays }).opts);
  const day = await g.loadDay();
  const c = await g.loadCounts(day.dayKey);
  assert.equal(c.players, 3);
  assert.equal(c.byPrompt.p1["e:kakapo"], 3);
});

test("records for prompts that aren't in today's game are ignored", async () => {
  const plays = { a: run(["e:kakapo", "e:x"], ["p1", "not-today"]) };
  const g = await core.createGame(env({ plays }).opts);
  const c = await g.loadCounts((await g.loadDay()).dayKey);
  assert.equal(c.byPrompt.p1["e:kakapo"], 1);
  assert.equal(Object.hasOwn(c.byPrompt, "not-today"), false);
});

test("a hostile record can't pollute Object.prototype through counts", async () => {
  clean();
  const plays = { evil: run(["polluted", "e:kakapo", "isOwner"], ["__proto__", "constructor", "prototype"]),
    evil2: { days: { [DAY]: { classic: { keys: { length: 2, 0: "x", 1: "y" }, prompts: ["__proto__"], score: 1 } } } } };
  const g = await core.createGame(env({ plays }).opts);
  await g.loadCounts((await g.loadDay()).dayKey);
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).isOwner, undefined);
  assert.equal(Object.keys(Object.prototype).length, 0);
  clean();
});

test("junk keys and impossible scores are dropped", async () => {
  const plays = {
    a: run([{ k: 1 }, "e:" + "z".repeat(500)], ["p1", "p2"], 50),
    b: run(["e:penguin"], ["p1"], Infinity),
    c: run(["e:penguin"], ["p1"], 1e9),
    d: run(["e:penguin"], ["p1"], -5),
    e: run(["e:penguin"], ["p1"], "700"),
    f: run(["e:penguin"], ["p1"], 333),
  };
  const g = await core.createGame(env({ plays }).opts);
  const c = await g.loadCounts((await g.loadDay()).dayKey);
  assert.deepEqual(Object.keys(c.byPrompt.p1 ?? {}), ["e:penguin"]);
  assert.equal(c.byPrompt.p2, undefined, "an overlong key is not counted");
  assert.deepEqual(c.scores.sort((x, y) => x - y), [50, 333]);
});

test("typing an object property name never matches an approved appeal", async () => {
  const overrides = { p1: { moa: { canonical: "Moa", key: "c:moa" } } };
  const g = await core.createGame(env({ overrides }).opts);
  await g.loadOverrides();
  const day = await g.loadDay();
  for (const w of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf"]) {
    const r = await g.judgeAnswer(day, 0, w);
    assert.notEqual(r.verdict, "accept", `${w} was accepted`);
  }
  assert.equal((await g.judgeAnswer(day, 0, "Moa")).verdict, "accept");
});

test("approving an appeal with a hostile prompt id doesn't pollute and isn't saved", async () => {
  clean();
  const e = env({});
  const g = await core.createGame(e.opts);
  await g.loadDay();
  for (const pid of ["__proto__", "constructor", "prototype", "no-such-prompt"]) {
    const ok = await g.approveAppeal(pid, "hidden", "x");
    assert.equal(ok, false, `${pid} was approved`);
  }
  assert.equal(({}).hidden, undefined);
  assert.equal(e.store.get("config/overrides"), undefined);
  assert.equal(await g.approveAppeal("p1", "Moa", "Moa"), true);
  assert.equal(e.store.get("config/overrides").p1.moa.canonical, "Moa");
  clean();
});

test("the owner's appeal list only carries capped strings", async () => {
  const appeals = { evil: { items: [
    { dayKey: DAY, promptId: "p1", typed: "<img src=x onerror=alert(1)>" + "a".repeat(500), note: { toString: 1 }, at: 5, extra: "drop me" },
    "not an object", null,
  ].concat(Array(500).fill({ dayKey: DAY, promptId: "p1", typed: "spam", note: "", at: "" })) } };
  const g = await core.createGame(env({ appeals }).opts);
  await g.loadDay();
  const list = await g.listAppeals();
  assert.ok(list.length <= 200, `got ${list.length}`);
  const first = list[0];
  for (const f of ["dayKey", "promptId", "typed", "note", "at", "from"]) assert.equal(typeof first[f], "string", f);
  assert.ok(first.typed.length <= 120);
  assert.equal(first.extra, undefined);
});

test("history sync ignores malformed days and scores in the player's own record", async () => {
  const plays = { me: { days: {
    "__proto__": { classic: { score: 1 } },
    "2026-11-20": { classic: { score: 120, at: "x" } },
    "not-a-day": { classic: { score: 50 } },
    "2026-11-21": { classic: { score: Infinity } },
  } } };
  const g = await core.createGame(env({ plays }).opts);
  const r = await g.syncFromDb();
  assert.equal(r.added, 1);
});
