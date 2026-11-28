# Open Chess Trainer

**A free, open-source course that teaches chess tactics step by step:** understand an idea, see it worked out, practise it with help, solve it alone, then recognize it when nobody tells you what to look for. Play Stockfish to put it into practice.

> **Status: beta.** Seven chapters (Free pieces, Mate in one, Forks, Pins, Skewers, Discovered attacks, Mate in two) with original lessons, a 2,000-puzzle Rush pool, Play vs Stockfish, game review, Stats and Feedback. More chapters are coming; see [Roadmap](#roadmap).

## What it does
- **A guided course, skill by skill.** Board habits first (checks, captures, threats, undefended pieces), then forks, pins, skewers and discovered attacks, deeper tactical ideas, mating patterns, and combinations.
- **The same six steps in every chapter:**
  1. **Understand:** a short, original lesson.
  2. **See:** worked examples you step through.
  3. **Guided:** puzzles with a hint ladder (idea → piece → move).
  4. **Independent:** fresh puzzles, no help.
  5. **Recognize:** a mixed set where the theme isn't announced.
  6. **Revisit:** spaced review of what you missed.
- **Honest feedback.** Course puzzles are checked by Stockfish in advance: another winning move is accepted, and a wrong move is explained. Elsewhere, any checkmate counts, and a non-matching move is reported as such, never with an invented refutation.
- **Motivation:** XP, streaks, daily quests, Puzzle Rush.
- **Play vs Stockfish** at approximate strengths, with clocks, a live material score and a game review that explains each mistake.
- **No account needed.** Progress stays in your browser; signing in with Google adds sync across devices.

| Learn: a course, chapter by chapter | Lessons with worked examples you step through |
|---|---|
| ![Learn](docs/screenshots/01-learn.png) | ![Lesson](docs/screenshots/02-lesson.png) |
| **Puzzles: the opponent moves first, then you** | **Play Stockfish to apply it** |
| ![Puzzle](docs/screenshots/04-puzzle.png) | ![Play](docs/screenshots/05-play.png) |

Three measures are kept separate and never presented as a human rating:
- **course progress:** the skills you have demonstrated;
- **puzzle rating:** your performance on this trainer's puzzles;
- **Stockfish level:** an approximate practice difficulty.

## Train on your own games

- **Game report:** accuracy for both sides (this app's formula, not chess.com's), every move classified (book, great, best, good, inaccuracy, mistake, blunder), opening name, evaluation bar and badges on the board.
- **Learn from this game** (the default review): the moments that cost you most come back as puzzles, find the better move, see what happened, then one takeaway (your pattern and what to practise). The full analysis (report, chart, guided review, all moves) is one click away.
- **Drills:** every mistake you make in an undecided position becomes a position to solve again, on a spaced schedule (1, 3, 7, 16, 35 days). Stockfish judges your answer: within 0.6 pawns of its best counts.
- **Coach mode** (Play): after each move, Stockfish warns you if it loses 1.5 pawns or more and lets you take it back. Coached games are practice and never rated.
- **Today's plan** on Home (about 30 minutes): drills, puzzle review, your weakest theme, one slow game.
- **Import your chess.com games** (Play → Import, a PGN from chess.com → Games → Archive). They get the same review and drills, and Stats shows your rating curve, results by opening and blunders per game. They never change the estimate against the computer, and opponents' usernames are never sent to the AI.

All of this works without an AI key.

## Coach (AI optional)

Links playing and learning. **Code computes the facts; the AI only explains them.**

**Without any API key:**
- a suggested Stockfish level and the chapters that need work (mistakes in your games, due reviews, first-try accuracy);
- game review: step through the engine's line after your move, and its better line, on the board;
- "Practise" on mistakes whose theme the board proves (hung piece, ignored threat, forks, mates, discovered checks). Many quiet mistakes get no theme.

**With a key:** the Coach panel (top bar, or press C) docks beside the page on wide screens, suggests questions for the page you are on, and turns moves from your game into links that jump the board. "Review with coach" and "why?" on a mistake, streamed with the model's reasoning. Set `MISTRAL_API_KEY`, or `AI_BASE_URL` + `AI_API_KEY` + `AI_MODEL` for another OpenAI-compatible provider, then rebuild. AI buttons are hidden when no key is set.

- **Sent to the provider:** your statistics, your game moves and positions, and your chat. Not your name or email.
- **Cost and access:** the server's key pays for every user's questions. They are limited per user (10 a minute, 100 a day); with Google sign-in, set `ALLOWED_EMAILS`. Guests who are not signed in cannot use the AI.
- **AI can be wrong,** especially about *why* a move fails. Check it on the board.

## Sources and credits
| What | Source |
|---|---|
| Puzzles | [Lichess puzzle database](https://database.lichess.org/#puzzles), public domain (CC0), taken from real games |
| Lessons and teaching positions | Original to this project |
| Engine | [Stockfish](https://github.com/official-stockfish/Stockfish) (GPLv3): WebAssembly in the browser, native in the pipeline |
| Board | [chessground](https://github.com/lichess-org/chessground) by lichess.org (GPLv3) |

All dependencies and licenses are listed in [THIRD_PARTY.md](THIRD_PARTY.md).

## Tech stack
| Layer | Choices |
|---|---|
| App | React 18, TypeScript, Vite, Tailwind CSS v4, TanStack Router, XState v5 (each behaviour is a state machine), Dexie (IndexedDB), chessground, chess.js, Stockfish WASM in a Web Worker |
| Server | Node 22, Hono, Better Auth (Google sign-in), SQLite (better-sqlite3) |
| Pipeline | Python 3.9+, python-chess, Stockfish (native) |
| Delivery | One Docker image (app + API) |

## Running it
```bash
cp .env.example .env                       # AUTH_MODE=local: single user, no sign-in
docker compose up --build                  # http://127.0.0.1:8090
```
Development:
```bash
cd server && npm ci && AUTH_MODE=local PORT=8790 npm run dev
cd app && npm ci && npm run dev            # http://localhost:5190 (proxies /api to :8790)
cd app && npm test; cd ../server && npm test
```
This project uses its own ports (8090, 5190/8790), Compose project and volume (`chess-puzzles_db`), browser database (`open-chess-trainer`) and auth cookie prefix (`oct`). It can run next to other local apps without sharing data.

## Feedback loop
Users send bugs and ideas from the **Feedback** button. You and your coding agents triage them with `cd server && npm run feedback -- list | next | show | set` (needs `FEEDBACK_ADMIN_TOKEN`); the procedure is in `.agents/skills/feedback-loop/SKILL.md`. Mirroring reports to GitHub issues is optional and **off by default**.

## Building the puzzle pack
```bash
python3 -m venv .venv && .venv/bin/python -m pip install chess zstandard pyyaml pytest
.venv/bin/python pipeline/fetch.py       # ~310 MB Lichess dump, pinned by sha256 in data/dump.json
.venv/bin/python pipeline/coverage.py    # pipeline/out/coverage.md: puzzles per theme and rating band
STOCKFISH=/path/to/stockfish .venv/bin/python pipeline/pack.py   # app/public/data/pack.json
```
The built pack (`app/public/data/pack.json`, CC0) and its manifest are committed, so the Docker image needs no pipeline run. The curriculum lives in `pipeline/curriculum.yaml`, the lessons in `content/lessons/`. Selection is deterministic for a given dump checksum and `selection_version`; `pipeline/out/pack-manifest.json` records the dump, the engine and its node budget, and the pack checksum.

## Roadmap
1. ~~Data model~~, ~~coverage report~~, ~~pilot pack~~, ~~7 chapters~~.
2. **Small public beta** with friends: a beginner can understand a tactic from the lesson, solve guided examples, recognize it unannounced, and revisit mistakes, with no outside help.
3. **More chapters** from the coverage report: removing the defender, deflection, attraction, defense, back-rank and other named mating patterns, combinations.
4. **Then:** puzzle rating (Glicko-2, first unassisted attempts only), weakness-based quests, theme mastery, a daily puzzle.

## Contributing
Issues and pull requests are welcome, especially new lessons (`content/lessons/*.md`: original text, teaching positions validated by `pipeline/pack.py`) and curriculum chapters (`pipeline/curriculum.yaml`, sized from `pipeline/out/coverage.md`). Run the tests before opening a PR:
```bash
cd app && npx tsc -b && npx vitest run
cd ../server && npx vitest run
cd .. && .venv/bin/python -m pytest -q pipeline/tests
```

## License
GNU GPL v3 (`LICENSE`), as required by Stockfish and chessground. The puzzle data is CC0.
