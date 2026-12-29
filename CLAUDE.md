# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current State

This repository hosts **four independent static apps** that share one GitHub
Pages deployment. All are dependency-free vanilla HTML/CSS/JavaScript with no
build step, no package manager, and no bundler.

| Path | App |
| --- | --- |
| repo root | **まいにち スタディ** (formerly なつやすみ スタディ) — year-round study PWA for Japanese elementary 1st/5th graders |
| `mlb/` | Japanese MLB daily stats (built by `backend/`) |
| `game/` | **GRAVIX** — one-tap gravity-flip action game |
| `tama/` | **たまくずし** — turn-based ball-shooting brick breaker (killing-time game) |

They do not share CSS, JS, state or service workers. Changing one must not
touch the others.

## Running / Developing

Service Worker requires an HTTP origin (not `file://`). Serve from the **repo
root** so paths match production:

```bash
python3 -m http.server 8000   # / = study app, /mlb/ , /game/ , /tama/
```

Test commands that do exist:

```bash
cd backend && python3 -m unittest    # MLB formatter tests (offline)
node scripts/test-game.mjs           # GRAVIX simulation tests (offline, no browser)
node scripts/test-tama.mjs           # たまくずし physics, rules, save data, bot-measured difficulty (~20s)
node scripts/test-study.mjs          # study app: math answers re-derived from the question text, choices, explanations, DATA, review schedule, sw.js ASSETS
```

There is no linter. For anything visual, drive it in a browser — Playwright is
installed globally (`/opt/node22/lib/node_modules/playwright`) with Chromium at
`/opt/pw-browsers/chromium`; `playwright install` is not needed.

Pure-function code that can be checked in Node without a browser:
`js/generators.js` (math generators, `mathWhy`, `mathMistake`, `generateSimilar`), `js/srs.js` (review schedule), `js/strokecheck.js` (stroke-order judge) and `game/js/{core,world}.js` (see the
`new Function(code + "; return X;")` trick in `scripts/build-strokes.mjs`).

## Architecture

Single-page app; screens are rendered by swapping `#screen`'s innerHTML from JS.

- `index.html` — shell (topbar + `#screen`) and script tags.
- `js/data.js` — non-math question banks (`DATA[grade][subject]`), `BADGES`, `SUBJECTS`, `SHOP` (avatars + color themes), `WRITING_SETS` (かきとり character sets: hiragana/katakana/kanji as `{c, yomi}`), and `WHY` (hand-written explanations for fact questions, keyed by a distinctive **substring** of the question).
- `js/generators.js` — difficulty-aware math generators (`mathG1(diff)`/`mathG5(diff)` return generator arrays for `easy`/`normal`/`hard`; `generateMathSet(grade, n, diff)`), plus SVG helpers for the clock and area figures. Multiple-choice items live in `DATA`; numeric items use the on-screen keypad. Difficulty also trims choice count in `showQuestion` via `choiceCount()` (2/3/4). `mathWhy()` derives a step-by-step explanation from the generated question text and is attached as `item.why` in `generateMathSet` — SVG-only items (clock, rect area) set `why` inline since their numbers aren't in `q`.
  Each generated item carries `gen`/`genDiff` (index into the `mathG*` array) so `generateSimilar(grade, q)` can build another question of the same type; `mathMistake(q, given)` guesses *why* a given wrong answer is wrong (carry forgotten, added denominators, missing ÷2, decimal point…) and returns `null` when it can't tell.
- `js/srs.js` — spaced-repetition schedule for the にがて pool, pure (takes `today` as an argument): a wrong answer sets `step 0, due today`; a correct answer **on or after** `due` moves it +1 / +3 / +7 days (`REVIEW_GAPS`) and the next one clears it; a correct answer before `due` changes nothing (no cramming). Also owns the date helpers `dateKey`/`daysBetween`/`addDays` used by `app.js`. `migrateReview` converts old `hits` items. Loaded before `app.js`.
- `js/strokecheck.js` — stroke-order checking for かきとり, pure, in KanjiVG's 109×109 units. `svgPathPoints` flattens a stroke's `d` (KanjiVG only uses M/m/C/c/S/s; matches Chromium's `getPointAtLength` within ~0.2u), `resampleStroke` → 24 evenly spaced points, and `judgeStroke(user, refs, k, {tol, shift})` returns `ok` / `order` (another unwritten stroke fits much better) / `reverse` / `off`. `strokeShift` subtracts the drift of the strokes already accepted, so writing with the model hidden and the character off-centre still works. `scripts/test-study.mjs` writes every かきとり character with jitter and offset: all correct strokes must pass and every swapped order must fail — run it after touching thresholds. Loaded before `app.js`.
- `js/winter.js` — 冬休みモード, pure (takes `today`): `winterSeason` (12/20–1/20, `id` = starting year), one stamp per day (`winterStamp`, `WINTER_REWARDS`; missed days never lose stamps), `WINTER_BANK` (questions with inline `why`; `s` = the subject their stats and にがて go to) and `WINTER_MATH` word problems. `app.js` builds the mission in `startWinter` (`round.mixed` = each question carries its own `subject`); state is `profile.winter = {id, days}`, `settings.winter` hides it. `WRITING_SETS` entries with `winter: true` (かきぞめ) are listed only in season. New word problems must be added to `solveW()` in the test.
- `js/speech.js` — makes read-aloud natural, pure: `naturalText` turns common hiragana words back into kanji (for correct accent) and drops わかちがき spaces next to kanji/katakana/digits — **kana–kana spaces are kept on purpose** (joining them causes mis-segmentation); `speechSentences` gives one utterance per sentence; `speechTone`; `voiceScore` ranks voices by name *and* `voiceURI` (enhanced/premium/neural > Google > compact > Eloquence; network voices are avoided offline). `toReadable(q, plain)`: pass `plain` for explanations so 「」 is not masked.
- `voice/*.mp3` + `js/voice-index.js` — pre-recorded speech (VOICEVOX:No.7 読み聞かせ; **the credit in the parent screen is a licence requirement**, non-commercial personal use only). File name = `voiceKey(sentence)` (`js/speech.js`), so changing a sentence, `naturalText` or a reading rule silently drops it back to the device voice: run `node scripts/collect-voice.mjs --check`, then collect + `scripts/build-voice.py` (setup in its header) for missing ones. `scripts/voice_reading.py` decides reading and accent (strips 「」/spaces, turns kana words into kanji via `KAN` so homographs like 花/鼻 get the right accent, runs pyopenjtalk-plus, then `FIX`); print them all with `python scripts/voice_reading.py texts.json` and read them after changing sentences. Set `VOICE_OUT` to record elsewhere first. `speak()` uses recordings only if *every* Japanese sentence of the utterance has one, else `speakDevice`. Clips are header-less CBR MP3 so they can be concatenated into one Blob; one reused `<audio>` is unlocked on the first tap (iOS). `sw.js` keeps them in a separate `natsu-voice-*` cache that survives `CACHE` bumps (bump `VOICE_CACHE` only when re-recording existing sentences). Math (questions, `mathWhy`, `mathMistake`, winter word problems) has numbers that vary, so only the most frequent sentences are recorded whole; every other one is split by `voiceUnits()` (`js/speech.js`, e.g. `15ひく|5は|10、`) and joined from unit clips keyed `voiceKey("+" + unit)` (`partKeys` in `app.js`: whole clip if it exists, else units). Units are synthesized *in context* (`unit_query` in `scripts/build-voice.py`: carrier words before/after are generated and dropped so the pitch is mid-sentence) and saved with `-reservoir 0` minus the first 2 MP3 frames, so joins have no gap. After changing a math sentence or `voiceUnits`, `collect-voice.mjs --check` samples thousands of math items and must report 0 unreadable sentences.
- **When changing generators or DATA, run `node scripts/test-study.mjs`.** It recomputes every math answer independently from the question text (fractions/decimals exactly), so a new question type must be added to its `solve()` too. Equal-value distractors (e.g. `10/6` for `5/3`) are only allowed when the prompt says 約分.
- `js/strokes.js` — `STROKES[char]` = array of SVG path `d` strings in stroke order (viewBox 109×109), extracted from **KanjiVG** (CC BY-SA 3.0 — keep the attribution header; the file is a derivative under the same license). Used by the writing pad's 書き順 animation (`animateStrokes`, via `pathLength="1"` + `stroke-dashoffset`). Regenerate with the one-off script in git history if `WRITING_SETS` gains characters.
- `js/app.js` — app core: state model + `migrate()`, screen renderers (grade select, home, quiz round, result, badges, shop, かきとり/writing, タイムアタック/time-attack, parent), scoring, badges, streak, the にがて/review pool (`addWrong`/`removeWrong`/`startReview`), time attack (`startTimeAttack`/`finishTimeAttack`, `attackTimer` interval — `round.timed` reuses `showQuestion`/`finishQuestion`; double coins + combo, never touches `stats`/`wrong`; **always `clearAttackTimer()` when leaving a screen**), the calc memo (a full-screen sheet appended to `<body>`, *not* inside `#screen`: `openMemo`/`closeMemo`/`resetMemo`; strokes are stored as world-coordinate point lists on a 1000×1400 grid paper and redrawn on every pan/zoom so zoom stays sharp; 1 finger draws, 2 fingers pinch/pan, wheel scrolls, Ctrl+wheel zooms; the sheet sets `touch-action:none` and cancels `touchmove`/`gesturestart` so the browser never zooms or scrolls the page; `render()` always calls `closeMemo()`; per-question blank, kept while the question is open), the writing pad — a full-screen `.write-sheet` (fixed, `touch-action:none`, cancels `touchmove`/`gesturestart`/`dblclick`; `html.write-lock` is added by `showWritingCard` and removed by `render()`), strokes kept as 109-unit point lists in `pad` and redrawn on resize (`padLayout`/`padDraw`); with `settings.strokeCheck` on, each finished stroke goes through `judgeStroke` (`padFinishStroke`): a wrong one flashes red, is removed, and `hintStroke` animates the expected stroke with a start dot; a fully correct character earns +3 coins; KanjiVG stroke-order animation (`animateStrokes(only)` — paths stay hidden until their turn, dasharray `1 2` so the pre-draw dot sits at the stroke's start), wrong-answer explanations (`showExplain` = given-vs-correct comparison, a mistake hint from `mathMistake`/`choiceMistake`, the `explainFor` text split into numbered steps, a `pointFor` tip, and a 🔁 similar-question button that splices one `extra` item into the round; `explainFor` = generated `q.why` → `mathWhy` → `WHY` substring match → question-pattern rules → plain restatement; it blocks auto-advance until tapped, except in time attack), daily goal (`roundsToday`/`checkGoal`/`recommendSubject`, `settings.dailyGoal`, `goalDate`/`goalDays`), the にがて pool is spaced repetition (`hitWrong` → `reviewCorrect` in `js/srs.js`; each item has `step`/`due`; home shows only items due today, `startReview(onlyDue)`), backup export/import in the parent screen, voice read-aloud (`speak`/`toReadable` with `chooseVoice` = `settings.voiceURI`, else the best `voiceScore`; `READ_FIX`/`READ_FIX_NUM` (applied first by `fixReading`) pin readings the TTS gets wrong, e.g. 何日→なんにち / 何で→なにで — numeric entries are regexes so 11日 is not touched; `READ_RULES` normalizes units/symbols; speed is `settings.rate` (`slow`/`normal`/`fast`, `null` = grade default via `rateKey()`), `speak(text, force, slow)` with the 🐢 button passing `slow`; choices read aloud on long-press (`setupLongPress` sets `data-lp` so the following click is not an answer); `PRAISE_OK`/`PRAISE_NG` spoken when `settings.praise` (correct answers, explanation lead-in, result screen — the next-question delay grows to 1300ms so the praise isn't cut off), `splitSpeech` routes English runs to an English voice, reading-questions mask 「」 so the answer isn't spoken), appearance (`applyTheme` sets CSS vars from `SHOP.themes`, `avatarEmoji`), and persistence.
- State is a single object persisted to `localStorage` under `natsuyasumi_v1` (kept despite the rename — changing it would orphan every existing save), with a separate profile per grade (`g1`/`g5`). When adding profile fields, extend `freshProfile()` **and** `migrate()` so existing saves upgrade cleanly.
- `manifest.webmanifest` + `sw.js` provide the PWA/offline layer; `sw.js` uses a cache-first strategy and lists all app assets in `ASSETS` — **update that list AND bump the `CACHE` version string when adding or renaming files**. Because it is cache-first with no revalidation, *any* edit to root `index.html`/`css/`/`js/` needs a `CACHE` bump or existing installs never see it. Its four fetch rules and the cross-app cache invariants are described under [Service workers](#service-workers-two-of-them-one-origin).
- `icons/` holds `icon.svg` plus a PNG set (96/192/512, `icon-512-maskable.png`, `apple-touch-icon.png`). The PNGs are rasterized from the SVG via Chromium (see git history for the one-off script); regenerate them if the SVG changes. Note this SVG contains a `<text>` element in a Japanese font, so it rasterizes with a fallback face on Linux — `game/icons/icon.svg` deliberately avoids `<text>` for that reason.

## Second app: Japanese MLB daily stats (`backend/` + `mlb/`)

A separate, self-contained feature lives alongside the study PWA. It fetches
active Japanese MLB players' stats daily and publishes a page **without
touching the study app**.

- **Data source:** public MLB Stats API (`statsapi.mlb.com`, no key), via
  `urllib` — standard library only, no `requirements.txt`.
- **`backend/mlb_stats.py`** — network layer (`fetch_japanese_players`,
  `fetch_player_stats`, `fetch_game_result`, `fetch_games`, `fetch_standings`,
  `fetch_leaders`, `collect_stats`; auto-detects players by
  `birthCountry == "Japan"`, pulls season totals + each player's latest game and
  the team's win/loss & score, plus the day's schedule with live linescores, all
  six division standings and the league leaderboards) and a pure formatting
  layer (`format_report` → Markdown, `format_html` → standalone HTML). Player
  names are shown in Japanese via `JAPANESE_NAMES`/`to_japanese` (English
  fallback), teams via `TEAM_NAMES`, divisions via `DIVISION_NAMES`; the
  leaderboards rendered are listed in `LEADER_CATEGORIES`.
  Each extra section is fetched through `_safe`, so one endpoint failing leaves
  that section empty instead of failing the whole run.
- **`backend/scheduler.py`** — run `python3 scheduler.py --mlb-report` to write
  `backend/reports/{date}.md` + `latest.md` and the web page `mlb/index.html`.
  The default no-arg invocation stays offline (heartbeat only) so
  `scheduler-test.yml` keeps passing.
- **Tests:** `cd backend && python3 -m unittest` (offline formatter tests).
- **Daily job:** `.github/workflows/mlb-daily.yml` (daily cron + manual) runs
  the report, commits `backend/reports/` and `mlb/index.html` to `main`, then
  calls `pages.yml` to republish the site. A `notify-failure` job (`if:
  failure()`) opens — or comments on the existing — `ci-failure` issue with the
  run URL, so a broken daily run is noticed instead of silently taking the site
  down for days.

### Live refresh (the page updates when opened)

`mlb/index.html` is a **data snapshot plus one renderer**, not a static page:

- `format_html` emits only the shell: CSS, the hero, an empty
  `<main id="app"></main>`, `<script id="mlb-data" type="application/json">`
  (the snapshot) and `_PAGE_JS`. **JavaScript is the only renderer** — Python
  builds no page HTML. Keep it that way: the previous design rendered the same
  markup twice (Python + JS) and drifted apart in practice.
- On load the script draws the embedded snapshot immediately, then re-fetches
  players, schedule, standings and leaders from the MLB API and redraws. A
  blocked API, an offline phone or an API change leaves the snapshot on screen
  rather than an empty page.
- The `mlb-data` payload keys are the contract between the two layers:
  `generated_at, season, players, games, standings, leaders, teams, divisions,
  names, categories`. `teams`/`divisions`/`names`/`categories` are the lookup
  tables, shipped so the client can localise *refreshed* data too. It is
  serialised with `</` escaped so a player name can't close the script tag.
- The page has **three tabs** (選手 / 順位表 / 個人成績) driven by
  `location.hash`, so a reload returns to the same tab.
- 選手 is **one card per player**: today's line and the season totals sit
  together, sorted by most recent game (a player with no game log sorts last),
  with a status chip derived from `games` — `試合中 5回裏 3-2` / `試合終了 勝
  5-3` / `試合前 08:10 開始`. A player is matched to a game by `team_id`, and
  because the US date and JST disagree, `collect_stats` fetches **today and
  yesterday** (UTC) and the client picks Live > latest Final > next Preview.
- 順位表 highlights the divisions' teams that have a Japanese player
  (`players[].team_id`); 個人成績 highlights Japanese leaders by player id, or
  by name via the `names` table when the leader isn't in the shipped roster.
- `collect_stats` still emits `hitters`/`pitchers`/`recent` because the Markdown
  report renders those as tables; the page ignores them.
- Player ids come from the daily build, so a newly arrived Japanese player
  appears in the 選手 tab after the next daily run, not instantly.
- `sw.js` cooperates: it ignores cross-origin requests (otherwise the MLB API
  responses get cached and the page freezes on stale numbers) and uses
  network-first for `/mlb/`. Bump `CACHE` when changing it.
- **Verifying the renderer:** `python3 -m unittest` only checks the payload and
  that features are present in the bundle. Behaviour is checked in a browser —
  build a page from a fixture snapshot, stub `window.fetch`, then dump the DOM /
  screenshot with `/opt/pw-browsers/chromium --headless --no-sandbox
  --virtual-time-budget=3000` at desktop and phone widths.

## Third app: GRAVIX — one-tap action game (`game/`)

A self-contained game at `game/`, published at `/ms/game/`. It shares **nothing**
with the study app — its own CSS tokens, its own `localStorage` key, its own
manifest and its own service worker. Nothing outside `game/` was changed for it
except the root `sw.js` (see below) and this file.

```
game/index.html      shell: canvas + DOM overlay, all iOS meta tags
game/css/game.css    tokens, HUD/menus, safe-area, the iOS countermeasure CSS
game/js/core.js      G namespace, math, seeded RNG, storage, Web Audio, input
game/js/world.js     the simulation — DOM-free, deterministic
game/js/render.js    canvas drawing, parallax, trail, particles, shake, HUD
game/js/game.js      fixed-step loop, pause/resume, screens, boot, SW registration
game/sw.js           CACHE = "ms-game-v3"
scripts/test-game.mjs        simulation tests (not published)
scripts/build-game-icons.mjs SVG → PNG rasterizer (not published)
```

**The load-bearing rule:** `core.js` and `world.js` never touch `document`,
`window`, `Date`, `performance`, `Math.random` or `requestAnimationFrame` at
load time or inside the simulation. All randomness comes from the seeded
`world.rng`; all time is tick counts. That one rule buys determinism across
60/120Hz iPhones, and lets `scripts/test-game.mjs` run the whole game headlessly
in Node.

- **Fixed timestep.** `G.World.step(world, input)` advances exactly one 1/60s
  tick and **deliberately takes no `dt`** — a test asserts `step.length === 2`
  so frame-rate-dependent physics cannot be reintroduced. `game.js` runs an
  accumulator and interpolates rendering with an `alpha`. A gap longer than
  250ms (backgrounding, GC) is treated as *one* frame, never caught up.
- **Pause is not optional.** `visibilitychange`/`blur`/`pagehide` pause the run;
  returning goes through an overlay and a 3-2-1 countdown, never straight back
  into play. Dying while the phone was in your pocket is the worst possible bug
  here.
- **Fairness is enforced, not hand-tuned.** Every obstacle pattern leaves either
  the floor path or the ceiling path open (never both blocked), mid-air bars
  clear both surfaces by `MID_CLEAR`, and the gap before a pattern that forces a
  surface change is at least `switchDist(height, speed)` — the time to travel
  that height plus `REACTION` (0.24s, above human reaction time). **The speed cap
  (420 u/s), the tallest pillar (190u) and `PLAYER_X` (56) are derived from each
  other**: `switchDist` must fit inside the visible track (`W - PLAYER_X` = 304u),
  or an obstacle becomes unavoidable by the time it is on screen. Change one and
  `scripts/test-game.mjs` will tell you which invariant you broke.
- **Corridor height (350u)** is set by how long a crossing takes (~0.45s). Taller
  means dead air between obstacles.
- **Fixed logical world 360×460**, fit with `min()` scaling and *clipped* to
  `0..W` horizontally, so a landscape or very wide screen does not get extra
  lookahead. The floor/ceiling material is drawn past the clip to the screen
  edges, so there are no black bars. This also handles landscape, which is the
  only option — **iOS ignores the manifest's `orientation` and has no
  orientation-lock API**.
- **Rendering budget:** never `ctx.shadowBlur`/`ctx.filter` (software paths in
  Safari — glow is a wide translucent stroke under a thin bright one, plus a
  pre-rendered sprite); gradients built only on resize; no allocation in
  `draw()`; DPR capped at 2 (iPhone Pro reports 3 = 2.25× the fill rate); a
  fixed particle pool with swap-and-pop. Frame time is sampled and drops
  `quality` to .75 once if it stays above 1.25× budget for 2s.
  Look: synthwave neon — nebula + vignette **baked into one full-resolution
  image** on resize and blitted 1:1 (upscaling a half-res copy and a separate
  vignette pass cost ~4.5ms/frame in software Chromium), mirrored city
  silhouettes, perspective grids on floor/ceiling, accent colour per tier
  (`TIER_COL`), obstacles with the corridor-facing edge brightest (that edge is
  what kills you), additive (`"lighter"`) sprites/sparks/trail, shock rings and
  speed streaks from fixed pools. Keep decoration darker than obstacles, and
  never put an opaque overlay across the corridor during play (the LEVEL
  banner is text-only for that reason). To compare cost, time `G.Render.draw`
  in headless Chromium with a `getImageData(0,0,1,1)` after each call —
  without it canvas work is deferred and the numbers are meaningless.
- **Audio** is fully procedural Web Audio — zero binary assets, works offline.
  `AudioContext` is created inside the first `pointerdown` (iOS requirement) and
  resumed on return from background. **`navigator.vibrate` does not exist on iOS
  Safari**, so there are no haptics; impact is sold with hit-stop, shake and a
  sharper audio transient instead. The iOS ring/silent switch mutes Web Audio
  with no API workaround, hence the one-time hint on the title screen.
- **Storage:** `localStorage` key `ms_game_v1` (the `ms_` prefix matters —
  `hayuo8ll-del.github.io` is one origin shared by every repo on the account).
  Extend `fresh()` **and** `migrate()` together, same contract as the study
  app's `freshProfile()`/`migrate()`. Never write during play — `setItem` is
  synchronous; flush on game over, settings change and `visibilitychange`.
- **Daily + ghost (schema v2).** `G.Daily.dateOf(ms)` (JST date) / `seedOf(date)`
  give everyone the same course per day. The course depends **only on the seed**
  (`choosePending` reads the pattern's `curSurface`, never the player), so a run
  is fully described by `{seed, f: [ticks where evFlip fired], r: [ticks of
  G.World.resume()]}`. The day's best is stored as `daily.ghost` and replayed
  next to the player by `G.World.ghost()`/`ghostStep()`. Consequences: always
  resume through `G.World.resume(world)` and record that tick (never poke
  `invuln` directly), and keep every per-tick action in `game.js`'s `simTick()`
  — ghost step, world step, flip recording, `Render.react` — so `stepN` and the
  real loop cannot drift apart. A test replays 25 recorded runs (with pauses)
  and demands identical hashes.
- **Skins** are `G.Skins` in `core.js`: `cond(saveData)` pure predicates,
  granted in `finishRun` via `G.Skins.grant(d)`. Render colours are cached in
  `Render.setSkin()`; the trail/particles use `globalAlpha` + one colour string
  so `draw()` still builds no strings.
- **Adding or renaming a file under `game/` means updating `ASSETS` in
  `game/sw.js` AND bumping its `CACHE`** — same rule as the study app. Any edit
  to a cached file needs the bump too (cache-first), currently `ms-game-v3`.
- `game/icons/icon.svg` is geometry only (no `<text>`, so it rasterizes
  identically anywhere); regenerate the PNGs with
  `node scripts/build-game-icons.mjs`.
- Debug hooks, only with `?debug=1` or `?seed=N`: a frame-time overlay and
  `window.__gravix` (`world()`, `state()`, `stepN(n, pressFn)`, `hash()`), which
  is what makes headless Playwright checks practical — advance thousands of
  ticks instantly, then screenshot.

## Fourth app: たまくずし — turn-based brick breaker (`tama/`)

Design: `docs/superpowers/specs/2026-12-26-tama-design.md`. Shares nothing with
the other apps (own CSS, `localStorage` key `ms_tama_v1`, manifest, `tama/sw.js`
with `CACHE = "ms-tama-v4"` — **bump it on any edit to a cached file**).

- `js/core.js` (`T.rand`, `T.Balls` unlockable balls, `T.Store`, `T.Audio`) and
  `js/world.js` (`T.World`, the simulation) are **DOM-free, clock-free and never
  call `Math.random`**; `scripts/test-tama.mjs` runs them in Node.
- `World.step(w)` is one 1/60s tick. Fast-forward = more ticks per frame, never
  a bigger step. RNG state is the integer `w.rs`, so save → restore continues
  identically. `World.save` returns `null` mid-shot: closing the app during a
  shot resumes from just before it.
- Collisions resolve the **deepest overlap first**; that is what keeps balls
  from glitching on the seam between two adjacent blocks (tested).
- `baseHp(round)` was tuned with bots. Cubic or gentler growth loses to the
  multiplicative upgrades and the game never ends — rerun the test (section 5,
  `--balance` for every ball type) after touching it, `T.Upgrades` or `ballGain`.
- A shot is never cut off while it makes progress. Only after `STALL` ticks with no
  launch, landing or break do the remaining (trapped) balls drop through to the floor.
- `main.js` stops `requestAnimationFrame` when nothing moves (battery); call
  `wake()` after changing anything visible.
- **The page must never move**: on iOS any leftover page offset makes taps miss
  the drawn buttons. Only `.panel.long` (overflowing menu, set by `fit()`) may
  scroll; every other `touchmove` is cancelled and `settle()` resets drift.
- Icons: `node scripts/build-game-icons.mjs tama "#8fdcee"`. Debug hook:
  `?debug=1` → `window.__tama`; `?seed=N` fixes the course.

## Service workers (three of them, one origin)

There are three registrations: root `sw.js` (scope `/ms/`), `game/sw.js`
(scope `/ms/game/`) and `tama/sw.js` (scope `/ms/tama/`; every `/game/` rule
below applies to `/tama/` and `ms-tama-*` as well). A client is controlled by the **longest matching scope**,
so `/ms/game/` pages get the game's worker. Three things about this are easy to
get wrong, and all three are load-bearing:

1. **Root `sw.js` must pass `/game/` through** (`if (url.pathname.includes("/game/")) return;`).
   Without it, its cache-first rule pulls the game's files into the study app's
   cache and, offline, serves the study app's `index.html` at the game's URL.
2. **CacheStorage is per-origin, not per-scope.** Each worker's `activate` must
   delete only its own prefix (`natsu-study-*` / `ms-game-*`). The original
   `keys.filter(k => k !== CACHE)` deleted *every* cache on the origin, which
   would wipe the game's offline copy on every study-app cache bump.
3. **`caches.match()` without `cacheName` searches every cache on the origin.**
   Both workers pass `{ cacheName: CACHE }` so one app can never serve the
   other's stored response.

Root `sw.js` fetch rules, in order: non-GET → ignore; cross-origin → pass
through uncached (MLB API/photos); `/game/` and `/tama/` → pass through (rule 1); `/mlb/` →
network-first; everything else → cache-first with an `./index.html` fallback.

## Publishing (GitHub Pages)

The repository's Pages source must be **"GitHub Actions"** (Settings → Pages),
and nothing goes live unless a workflow deploys it. **If Pages is switched off,
only a human can turn it back on** — `Configure Pages` then fails with "Get
Pages site failed … Not Found", the deploy is skipped and the whole site (study
app included) stops loading. `enablement: true` cannot fix it: creating a Pages
site needs admin rights that `GITHUB_TOKEN` cannot hold. This happened after
2026-08-04 and took the site down until it was re-enabled by hand. **`.github/workflows/pages.yml` is the single
publisher** for the whole site and serves all four apps from one deployment:

| URL | Content |
| --- | --- |
| `https://hayuo8ll-del.github.io/ms/` | まいにち スタディ (repo root) |
| `https://hayuo8ll-del.github.io/ms/mlb/` | Japanese MLB stats (`mlb/`) |
| `https://hayuo8ll-del.github.io/ms/game/` | GRAVIX (`game/`) |
| `https://hayuo8ll-del.github.io/ms/tama/` | たまくずし (`tama/`) |

- It stages `_site` from the repo root with `tar`, excluding `.github/`,
  `backend/` and `scripts/` (none are referenced by the site; `scripts/` holds
  the one-off generators for `js/strokes.js` and `game/icons/`, plus
  `test-game.mjs`). Keep the root `.nojekyll` — it must reach `_site`.
- It checks out **`ref: main`** explicitly. Do not drop that: when called from
  another workflow the default ref is the *caller's* SHA, which would miss the
  commit that workflow just pushed.
- `pages.yml` triggers on push to `main`, manual dispatch, and `workflow_call`.
  `mlb-daily.yml` must keep calling it, because commits pushed with
  `GITHUB_TOKEN` never fire `on: push`.
- Adding a new page? Put it in a folder under the repo root and it publishes
  automatically — no workflow change needed.
