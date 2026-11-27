# Pool builder spec (Longtail content)

You build the answer pools for a set of prompts in Longtail, a daily rare-answer trivia game.
Players type an answer to each prompt under a 25 s clock. A pool decides which answers count,
which real thing the player meant, and how familiar each answer is (that seeds rarity scoring
before real player counts exist). Anything not in a pool goes to Claude for a slower check, so
coverage matters but precision matters more: never put a wrong answer in `entries`.

Prompts and their rules: `week.json` in the work folder (`prompts.<id>`). Follow each prompt's
`rules` exactly; they define the edge cases. A small real example is in `example/pool_example.json`.

## Output: one file per prompt, `pools/<id>.json` in the work folder

```json
{
  "promptId": "citrus_fruit",
  "entries": [
    { "id": "lemon", "name": "Lemon", "aliases": ["lemons", "limon", "citron (fr)"], "fam": 5 }
  ],
  "rejects": [ { "name": "Kiwi", "note": "not a citrus" } ],
  "unsure": [ "Citron melon" ],
  "sources": [ "https://en.wikipedia.org/wiki/List_of_citrus_fruits" ]
}
```

- `entries`: every valid answer you can find. Closed sets (US states, constellations, Shakespeare
  plays) must be complete. Open sets should run from the obvious to genuine deep cuts, from every
  region of the world, typically 150-600 entries. One entry per distinct real thing; `id` is a
  lowercase slug, unique in the file.
- `name`: standard English name.
- `aliases`: other names a player might type for the SAME thing: alternate and older names,
  common misspellings people really make, abbreviations, scientific names for species, names in
  major world languages where players would plausibly use them (Spanish, French, German,
  Portuguese, Italian, romanized Hindi, Chinese, Japanese, Arabic). Do not add plain plurals or
  capitalization variants; the engine handles those. An alias must never be the name of a
  different valid entry or a different real thing.
- `fam` (integer 1-5): how readily a typical adult player worldwide types it in 25 seconds.
  - 5: the top handful most people say first (for "A bird that can't fly": Penguin, Ostrich)
  - 4: the next tier of obvious answers (Emu, Kiwi, Dodo)
  - 3: well known but not top of mind (Cassowary)
  - 2: known to enthusiasts (Rhea, Kakapo, Moa)
  - 1: deep cuts (Takahe, Inaccessible Island rail, Elephant bird)
  Most entries in a big open pool are 1 or 2. Keep 5 for at most about 5 entries per prompt.
- `rejects`: wrong answers players will plausibly type, including traps (things that sound right
  but break the rules), close neighbors from adjacent categories, famous near-misses, and real
  words one or two letters from a valid entry. Aim for 50-300 per prompt. Each gets a short note.
- `unsure`: genuinely contested items where reasonable people disagree. Keep it short.
- `sources`: URLs you used.

## Facts

Check anything you are not certain of with WebSearch/WebFetch: membership lists, populations,
lengths, what counts in 2026 (for example, eurozone membership in 2026). Prefer Wikipedia list
pages and official sources. Use today's real date when deciding what is current.

## Validate before you finish

```
node tools/validate_pool.mjs pools/<id>.json
```

It checks schema, duplicate ids, alias collisions between entries, rejects that collide with
entries, fam distribution, and size (max 250 KB per file). Fix everything it reports.

## Rules

Write only your own assigned pool files (plus scratch files under `scratch/<your-name>/`).
Do not edit week.json or other builders' pools. Never read or write anything outside the work folder.
