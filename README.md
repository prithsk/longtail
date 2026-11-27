# Longtail

A daily rare-answer trivia game. Seven prompts a day, 25 seconds each. Common answers score a little and rare answers score a lot, and every prompt is a play in a football drive: rarer answers throw further, no answer in time is a sack, and reaching the end zone ends the game.

## Play

- **Locally on Windows:** double-click `local/start-longtail.bat`. It serves `docs/` on `http://localhost:8000`, reachable from this PC only, with nothing to install.
- **Any static server:** `npm run build`, then `python -m http.server 8000 --bind 127.0.0.1 --directory docs` and open `http://localhost:8000`.
- **GitHub Pages:** point Pages at the `docs/` folder on the main branch.

Run locally or on Pages, the game is a solo preview: rarity comes from built-in estimates, and borderline answers that the word lists can't settle show "couldn't check" without costing a try. Shared player counts and Claude checking only run when the game is hosted as a Claude artifact.

## How it works

**Scoring.** Each answer's share of players is blended with a prior from how familiar the answer is (`blended = (count + 30 × prior) / (players + 30)`), then scored as `10 + 36 × log10(1 / share)`, clamped to 10–100 points. Tiers run Herd, Shoulder, Tail, Deep tail and Outlier. Herd mode flips it and rewards the most common answer.

**Judging.** The answer engine (`engine/engine.mjs`) matches names, aliases and close misspellings against each prompt's answer pool, and guards against autocorrect tricks such as typing a placeholder name that fuzzy-matches a rare answer. Answers it can't settle go to Claude when the artifact runtime is available. A pending check never costs a try.

**The drive.** Each play gains `0.25 × points` yards from your own 25. A sack (no answer in time, or three misses) loses 7 yards. A touchdown ends the game, and your score is the points you earned.

**The field.** A low-poly Three.js scene with a broadcast camera behind the offense, 11 on 11, routes, pass rush, throws, sacks and a touchdown celebration. Devices without WebGL get a 2D field instead. Reduced-motion settings hold everything still.

**Content.** Prompts live in `content/bank.json` and answer pools in `content/pools/`. `engine/prepare.mjs` converts a pool into the engine's format, and `build_site.mjs` writes one file per day into `docs/data/days/`. `toolkit/` holds the tools a weekly job uses to add new days, each behind checks: schedule rules, pool validation, top answers accepted, placeholder names rejected, a blind spot-check and a static security scan.

## Layout

```
core.mjs              game core: scoring, judging flow, storage, sharing, database reads
ui/index.html         the whole interface, including the 3D and 2D fields
ui/vendor/            the parts of Three.js the field uses, bundled (MIT)
ui/fonts/             VT323 pixel font (OFL)
engine/               answer engine, pool converter, shared word lists, tuned pools
content/              prompt bank, answer pools, pool spec and validators
toolkit/              weekly content tools and runbook
local/                Windows localhost launcher (PowerShell, no installs)
test/                 unit, security, browser, smoke and regression tests
build_site.mjs        builds the static site into docs/
build_standalone.mjs  packs the site into one HTML file that opens from disk
```

## Build and test

```
npm install
npx playwright install chromium   # browser tests only
npm run build                     # writes docs/
npm test                          # unit and security tests
npm run test:e2e                  # 42 browser tests against ui/
npm run check                     # static scan, smoke test of every day, regression suite, engine probes
```

Set `CHROME_PATH` to use an installed Chrome in place of Playwright's Chromium.

## Security

See [SECURITY.md](SECURITY.md).

## Credits

Built with [Three.js](https://threejs.org) (MIT) and the [VT323](https://fonts.google.com/specimen/VT323) font (SIL Open Font License); both licenses ship in this repo. Answer pools were compiled from public reference sources. Longtail is an independent project and is not affiliated with any sports league, team or other game.
