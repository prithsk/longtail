# Longtail weekly content run

Reference copy. The scheduled task's own prompt holds the binding steps and limits; this file
explains the tools. Two artifacts are involved and nothing else:

- Game: `565f363c-a5e5-4f26-9e3e-503c758f2ab5` (https://claude.ai/artifact/BfbzHzGewVjPE9XL4p1cKe)
- Toolkit: this artifact

## When to add days

Add 7 days when the game's last scheduled day is less than 21 days after today. Otherwise
report "no run needed" and stop.

## Work folder layout

```
work/
  tools/          from the toolkit (validate_week, validate_pool, prepare, make_days,
                  check_days, spotcheck, security_static)
  example/        pool_example.json
  POOL_SPEC.md    how to build a pool
  used_prompts.json
  site/           live game files: core.js, engine.js, data/schedule.json, data/shared.json
  week.json       the new prompts
  pools/<id>.json one content pool per new prompt
  guesses.json    blind spot-check guesses
```

## Gates, in order (all must pass before anything is published)

```
node tools/validate_week.mjs week.json used_prompts.json site/data/schedule.json
node tools/validate_pool.mjs pools/*.json
node tools/make_days.mjs --week week.json --pools pools --site site
node tools/check_days.mjs site <comma-separated new days>
node tools/spotcheck.mjs site guesses.json
node tools/security_static.mjs site
```

## Publish

Only `data/days/<new day>.json` for each new day and `data/schedule.json`, to the game, with
publish_files mode patch and the live base_version. Then confirm with list_files that every
published sha256 matches the local file. Then republish this toolkit's `used_prompts.json` with
the new prompts appended.

## Never

Change index.html, core.js, engine.js, data/shared.json or an existing day file. Delete anything.
Change capabilities, rules or sharing. Touch any other artifact. Publish after a failed gate.
