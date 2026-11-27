# Security

## What the game protects against

**Other players' records.** When hosted as a Claude artifact, every player writes their own record to a shared database, and everyone reads the others to compute rarity. All of that data is treated as hostile:

- One vote per prompt per player, and only for prompts in that day's game, so repeating an answer thousands of times counts once.
- Records are read with own-property checks into prototype-free maps, so ids like `__proto__` can't pollute `Object.prototype`.
- Answer keys, scores and strings are type-checked and capped (scores must be finite and within 0–700).
- Appeals shown to the owner are rebuilt from capped strings with validated day and prompt ids, 25 per player and 200 in all.
- Approving an appeal only works for a real prompt id in a loaded day, and object property names such as `constructor` never match an approved answer.

**Database rules.** Everyone can read plays; each player can write only their own; only the owner can moderate plays and appeals; only editors can change configuration.

**The page.** Player text only ever reaches the page as text nodes or attribute values. The static scan (`test/security_static.mjs`) fails the build on HTML-injection sinks, `eval`, string timers, `javascript:` URLs, outside URLs, unexpected files or secrets.

**Third-party code.** Three.js ships as one locally bundled file whose SHA-256 is pinned in the static scan, so any change to it fails the build. Nothing loads from another server: fonts and the 3D engine are served with the game.

**Local server.** `local/serve.ps1` binds to `localhost` only, serves GET and HEAD for a fixed list of file types from the `site` folder, rejects any path that leaves it, and sends a strict Content-Security-Policy with `nosniff`.

## Known limits

These need a server to fix and are accepted for a client-side game:

- Answer pools and future days ship to the browser, so a determined player can read them.
- The clock runs on the player's device.
- A player can write a dishonest record of their own. It counts as one vote per prompt.

## Tests

`test/security.test.mjs` covers count stuffing, prototype pollution, junk data, hostile appeals and property-name answers. `test/e2e.mjs` includes a browser test that plants a hostile appeal with markup and checks that nothing runs and nothing is built from it.

## Reporting

Please open a GitHub issue for anything that looks like a security problem, without exploit details, and it will be followed up privately.
