# State machines

Every stateful behaviour in the app, explicit (XState, `app/src/machines/`) or implicit (durable
records, flags and cursors whose values form a lifecycle), with its states, invariants and
transitions. The last part lists the invalid states the code could actually reach, with evidence,
and what fixed them. **Keep this file in step with the code**: a change to a machine, a durable
record or a sync rule updates its section here in the same commit.

Notation: `A ─EVENT[guard]→ B / effect`. "Durable" means IndexedDB (client, Dexie `open-chess-trainer`)
or SQLite (server). Every invariant names the code or test that enforces it.

## Map

| # | Machine | Kind | Owner | Durable state |
|---|---|---|---|---|
| M1 | `puzzleSession` | XState | child of `run` / `rush` | `SessionRecord.puzzle` (PuzzleProgressRecord) |
| M2 | `run` | XState | `views/Session.tsx` via `core/runStore.ts` | `sessions['learn']` (SessionRecord) |
| M3 | `rush` | XState | `views/Rush.tsx` | none (attempt events only) |
| M4 | `vsComputer` | XState | `views/Play.tsx` `Game` | `gamesV2` (GameRecord) |
| M5 | `engine` | XState | `vsComputer`, `lib/analysis.ts`, `lib/judge.ts` | none |
| M6 | `auth` | XState | `app/data.tsx` | server session cookie |
| M7 | `sync` | XState | `app/data.tsx` | outbox, `synced` flags, cursors |
| M8 | `bookLoader` (pack loader) | XState | `app/data.tsx` | none |
| I1 | Session record lifecycle | implicit | store + M2 | `sessions['learn']` |
| I2 | Attempt commit (event + outbox) | implicit | store + M7 | `events`, `outbox` |
| I3 | Game record lifecycle | implicit | M4, Play menu, history, sync | `gamesV2.status`, `.synced` |
| I4 | Drill lifecycle (SRS) | implicit | `lib/drills.ts`, sync | `drills.box/due/status`, `.synced` |
| I5 | Puzzle SRS box | implicit, derived | `shared/progress.ts` fold | none (folded from events) |
| I6 | Local data owner | implicit | `bindOwner`, `bindThenEnable` | `meta['owner']` |
| I7 | Pull cursors | implicit | `core/sync.ts`, server | `meta[*Cursor]` |
| I8 | Device checkpoint | implicit | `core/sync.ts`, server | `sessions_checkpoint` |
| I9 | Play page mode | implicit (React) | `views/Play.tsx` | none |
| I10 | Drill board phases | implicit (React) | `components/Drill.tsx` | drill record (I4) |
| I11 | Game analysis cache | implicit | `views/GameReview.tsx`, `lib/analysis.ts` | `analysis` |
| I12 | Feedback status | implicit (server) | `/api/admin/feedback` | `feedback.status` |

---

## M1 `puzzleSession` — one attempt at one puzzle

Context: `k` (solver move index), `moves` (solver moves on the board), `hints` 0..3, `mistakes`,
`revealed`, `outcome` (set once the puzzle is over), `oneShot` (Rush), `run` (the run it belongs to).

| From | Event / condition | To | Effect |
|---|---|---|---|
| boot | restore has `outcome` | finishing | — (re-commit, idempotent) |
| boot | otherwise | playing | — |
| playing | entry | — | persist record (`saved:false`) |
| playing | HINT [hints<3 ∧ ¬oneShot] | playing | hints+1, persist |
| playing | MOVE | judging | apply move, `pending` = judged outcome |
| judging | correct ∧ last | finishing | moves+=uci, outcome solved |
| judging | any legal checkmate that is not the solution | finishing | outcome alternative (`isMateMove`, as on Lichess) |
| judging | correct | replying | moves+=uci |
| judging | alternative (accepted verdict) | finishing | outcome alternative |
| judging | slower_mate / unknown (engine policy, no verdict) | bouncing | info feedback, no penalty |
| judging | inconclusive | revealing | info feedback, no penalty |
| judging | wrong ∧ oneShot | finishing | mistakes+1, outcome failed |
| judging | wrong (engine verdict, or reference policy: "doesn't match the solution") | wrong | mistakes+1 |
| replying | entry | — | persist (solver move durable before the reply animates) |
| replying | after REPLY_DELAY | playing | apply the solution reply, k+1 |
| bouncing | after BOUNCE_DELAY | playing | restore position at k |
| revealing | after REVEAL_DELAY [has reply] | replying | play the solution move, revealed=true |
| revealing | after REVEAL_DELAY | finishing | play the solution move, outcome revealed |
| wrong | RETRY | playing | restore position at k |
| finishing | entry, always | saving | persist |
| saving | saveAttempt done | done (final) | — |
| saving | saveAttempt error | saveFailed | saveError |
| saveFailed | RETRY_SAVE | saving | — |

Invariants
- `outcome ≠ null` ⇔ state ∈ {finishing, saving, saveFailed, done}; the outcome is never changed once set.
- `result` = failed if mistakes>0, else hinted if hints>0 or revealed, else clean (`resultOf`). Rewards never pay for help.
- Stopping the actor cancels every pending delay: a reply can never land on another puzzle (owner unmount stops it).
- Every persist and save carries `run`; a write for a run that is no longer the current one is a no-op (I1).
- `fen` is already after the opponent's setup move (`initialFen` + `setup`); it is only highlighted, never re-applied.
- Restore replays `moves` through the solution line (`core/restore.ts` `replay`): a record persisted in
  `replying` resumes on the next solver turn, never half-applied. A record whose `puzzleKey` no
  longer matches the pack is ignored (fresh attempt).
- Tests: `machines/puzzleSession.test.ts`, `core/runStore.test.ts`.

## M2 `run` — a learning session over a frozen queue

| From | Event / condition | To | Effect |
|---|---|---|---|
| (context) | input | — | drop ids missing from the pack; the index follows the same puzzle (or the next surviving one) |
| boot | current puzzle saved | between | — |
| boot | index < queue.length | puzzle | — |
| boot | otherwise | complete | — |
| puzzle | child done | between | — |
| puzzle | EXIT | exited (final) | child stopped |
| between | NEXT [has next] | puzzle (re-entered) | index+1, puzzle=null; `advance(index, runId)` |
| between | NEXT | complete | — |
| between | EXIT | exited | — |
| complete | entry | final | `finish(runId)` (delete the record if it is still this run) |

Invariants
- `record.queue[record.index]` is the puzzle on screen; `record.puzzle?.puzzleId` is that puzzle or null.
- A content change never shifts the run onto a different puzzle than the one it was on (regression R3).
- All durable writes are scoped by `runId` (`core/runStore.ts` → `store.ts` `updateRun`/`endRun`).
- Tests: `machines/run.test.ts`, `core/runStore.test.ts`.

## M3 `rush` — Puzzle Rush (3 min, 3 strikes)

| From | Event / condition | To | Effect |
|---|---|---|---|
| ready | START{queue} | running.puzzle | new runId, endsAt = now + 3 min |
| running | after TIME_LEFT | over | child stopped |
| running | QUIT | over | child stopped |
| running.puzzle | child done, solved | running.next | score+1 |
| running.puzzle | child done, failed | running.next | strikes+1 |
| running.next | strikes ≥ 3 / queue exhausted | over | — |
| running.next | otherwise | running.puzzle | index+1 |
| over | RESTART | ready | — |

Invariants
- Each puzzle is a one-shot `puzzleSession` with `run = {runId, runKind:'rush'}` passed as input
  (previously read from a ref written during render).
- Not resumable by design. START is only offered with a non-empty pool (`Rush.tsx` disables the button).
- Known, accepted: a puzzle whose save is still in flight when time runs out is committed (the move
  was made in time) but not counted in the on-screen score; the personal best (from events) counts it.

## M4 `vsComputer` — a game against Stockfish

| From | Event / condition | To | Effect |
|---|---|---|---|
| boot | restore has gameId | playing.decide | rebuilt by replaying moves |
| boot | otherwise | setup | — |
| setup | START | playing.decide | new gameId, clocks |
| playing | RESIGN / ABANDON | over | engine CANCEL, loss |
| decide | entry | — | persist GameRecord |
| decide | result set | over | — |
| decide | engine to move | thinking | — |
| decide | otherwise | yourTurn | — |
| yourTurn | MOVE [legal] | decide | apply move, clocks |
| yourTurn | HINT | yourTurn | SEARCH with a hint id |
| yourTurn | ENGINE [hint id] | yourTurn | show hint |
| yourTurn | TAKEBACK [moves>0] | decide | undo your move + reply |
| yourTurn | after YOUR_FLAG [timed] | over | loss on time |
| thinking | entry | — | new request id, SEARCH |
| thinking | ENGINE [expected id] | decide | apply engine move |
| thinking | TAKEBACK [moves>0] | decide | CANCEL, undo your move |
| thinking | after ENGINE_FLAG [timed] | over | CANCEL, win on time |
| over | entry | — | persist |
| over | NEW_GAME | setup | — |

Invariants
- Results are applied only when their id equals `expected`/`hintExpected`; ids embed gameId, ply and a sequence.
- Clocks pause off-page (no persisted turn start); restore starts the turn again.
- Two tabs on one active game: last write wins per GameRecord (accepted; both are the same user).

## M5 `engine` — Stockfish worker

| From | Event | To | Effect |
|---|---|---|---|
| booting | `uciok` | booting | set options, `isready` |
| booting | `readyok` | ready | — |
| booting | SEARCH | booting | remember only the latest request |
| ready | queued request | searching | — |
| ready | SEARCH | searching | — |
| searching | entry | — | options + `position` + `go` |
| searching | info line | searching | track the best line |
| searching | `bestmove` | ready | emit RESULT unless superseded or cancelled |
| searching | SEARCH | searching | queue it, `stop` |
| searching | CANCEL | searching | clear queue, mark current cancelled, `stop` |

Invariants: one search at a time; a superseded or cancelled result is never emitted. Known,
accepted: CANCEL while booting is ignored (the queued request still runs; its result is dropped by
id at the caller). A worker that never boots leaves callers waiting (drills show "checking…").

## M6 `auth`

| From | Event / condition | To |
|---|---|---|
| checking | /api/me → local | local |
| checking | → user ∧ allowed | signedIn |
| checking | → user ∧ ¬allowed | notInvited |
| checking | → no user | signedOut |
| checking | error | noServer |
| local, signedIn, signedOut | RECHECK | checking |
| signedIn, notInvited | SIGN_OUT | signingOut |
| signedOut | SIGN_IN | redirecting |
| redirecting | sign-in request fails or returns no URL | signedOut |
| signingOut | done / error | checking |
| noServer | after 30 s / RECHECK | checking |

Invariant: `redirecting` either navigates to the provider URL or returns to `signedOut`; it never
navigates to an error page or to `undefined` (regression R5, `machines/auth.test.ts`).

## M7 `sync`

| From | Event | To | Effect |
|---|---|---|---|
| * | DISABLE | paused | in-flight flush promise is orphaned (keeps running) |
| paused | ENABLE | flushing | — |
| idle | FLUSH / after 30 s | flushing | — |
| flushing | done | idle | failures=0 |
| flushing | OfflineError | offline | failures+1 |
| flushing | other error | error | failures+1 |
| offline | FLUSH / after backoff (2 s·2ⁿ, ≤ 60 s) | flushing | — |
| error | FLUSH / after 60 s | flushing | — |

Wiring (`app/data.tsx`): auth local/signedIn → `bindThenEnable(uid)` then ENABLE + pack RETRY; any
other auth state → DISABLE. The binding is aborted when auth changes, so a late binding can no
longer re-enable sync after sign-out (regression R5).

Invariants (`core/sync.ts` `flush`)
- Outbox entries are removed only when acked; pushes are idempotent (events keyed by attemptId).
- A game or drill is marked `synced` only if its stored `updatedAt` is still the one that was
  pushed (`markSynced`). A version written while its push was in flight stays unsynced (R1).
- Overlapping flushes (orphaned promise after DISABLE→ENABLE, or two tabs) are safe: every push is
  idempotent, `markSynced` is version-checked, and a cursor that moves back only re-pulls.

## M8 `bookLoader` (pack loader)

Loads the public static pack `/data/pack.json` (no sign-in). `loading ─ok→ ready`, `─404→ notInstalled`,
`─other→ error`; `notInstalled|error ─RETRY→ loading`. `ready` ignores RETRY: the pack never reloads
under an active session (a rebuilt pack is handled by `puzzleKey` and the run queue filter).

---

## I1 Session record (`sessions['learn']`, `shared/session.ts`)

States: **none** → **active** (index < queue.length; `puzzle` null | in progress | finished-unsaved |
finished-saved) → **none**.

| Transition | Code | Guard |
|---|---|---|
| none/active → active (new run) | `startRun` (Chapter, Review, coach, RunComplete) | replaces any run |
| active → active (puzzle progress) | `savePuzzleRecord(rec, runId)` | runId matches |
| active → active (next puzzle) | `advanceRun(index, runId)` | runId matches |
| puzzle finished-unsaved → saved | `commitAttempt` | attemptId matches |
| active → none | `endRun(runId)` | runId matches |
| active → active (other device) | `adoptSession` | user choice on Home |
| unsupported schema → none | `loadSession` (never from a liveQuery) | — |

Invariants: one active run per device; only the run that owns the record writes it; the live query
uses `readSession`, which is read-only (Dexie forbids writes in a liveQuery).

## I2 Attempt commit

`commitAttempt` writes event + outbox entry + `puzzle.saved=true` in one transaction (all or
nothing). The event's `runId`/`runKind` come from the run that produced the attempt (passed by
`core/runStore.ts` and Rush), never from whichever run is current at commit time. Imported events
are queued in the outbox too, so a restored backup reaches the server (R4).

Outbox entry: **queued** ─push acked→ **deleted**. Re-queueing is a no-op (keyed by attemptId).

## I3 Game record (`gamesV2`, `shared/game.ts`)

Status: `active ─(mate/draw/flag/resign)→ finished`, `active ─ABANDON or new game from Menu→ abandoned`,
`any ─delete→ deleted` (tombstone, synced). Sync flag: `saveGame` sets `synced:false`; an ack of the
same `updatedAt` sets `synced:true`; `mergeGames` takes the remote version only when it is newer.

Invariant: at most one `active` game is resumed (`activeGame` = most recently updated). Finished,
abandoned and deleted games are terminal except that `deleted` can override any status.

## I4 Drill (`drills`, `shared/drills.ts`)

Box 1..5 (due date) → 0 (mastered): a miss → box 1, due tomorrow; a solve on/after the due date →
next box; a solve before the due date → unchanged. Status `active | deleted`. Same sync flag rules
as games (version-checked ack, newest `updatedAt` wins on merge).

## I5 Puzzle SRS box (derived)

Folded from events (`shared/progress.ts` `schedule`): not clean → box 1 due +1 day; clean before due
→ unchanged; clean on/after due → next box (1, 3, 7, 16, 35 days) → 0 (graduated). Deterministic
from the event set, so duplicates, imports and sync order cannot corrupt it.

## I6 Local data owner (`meta['owner']`)

`null ─first account→ uid` (guest data adopted), `uid ─same→ uid`, `uid ─other account→ uid'` (local
copy cleared: events, outbox, session, games, analysis, meta, drills). Accepted: unsynced events of
the previous account are discarded on a switch (they are never uploaded into another account).

## I7 Pull cursors

- Events: SQLite `rowid` (monotonic) — exact.
- Games and drills: `"server_ts|id"`, ordered by `(server_ts, id)`. One push writes all its rows with
  one `server_ts`; the old timestamp-only cursor skipped the rest of a push cut by a page boundary
  (R2). A legacy timestamp-only cursor is read as `(ts, "")`: it re-delivers that instant's rows and
  never skips one. Accepted: a server clock moving backwards could still hide rows written in the gap.

## I8 Device checkpoint (`sessions_checkpoint`)

Each flush PUTs this device's session (or null → delete). The server keeps the newer `updatedAt`.
Home offers another device's checkpoint when it is newer and a different run; adopting it copies
the record (a finished-unsaved puzzle is committed again with the same attemptId: idempotent).

## I9 Play page (`views/Play.tsx`)

`loading → game (restore | setup)`, `game ─Menu→ menu (Setup + Resume banner)`,
`menu ─Resume→ game`, `menu ─Start→ confirm → abandonGame → game(autostart)`. The game actor is
unmounted in the menu, so the paused game is only written by `abandonGame`.

## I10 Drill board (`components/Drill.tsx`)

`solve ─move→ checking ─engine→ right | wrong`, `wrong ─Try again→ solve`, `solve|wrong ─Show→ shown`.
The first answer only is reported (`reported` ref). Each drill is keyed, so state never leaks between drills.

## I11 Analysis cache

`absent → analysing (abortable) → cached (+ drills created)`. Aborted analysis caches nothing;
`isCurrent` re-analyses when the game's moves changed.

## I12 Feedback status (server)

`new` on submit; the admin can set any of `new, triaged, planned, in_progress, done, wontfix,
duplicate` (free graph, validated by `isFeedbackStatus`). Submissions are idempotent by client id.

---

## Reachable invalid states found (2026-11-29)

Ranked by impact. Each has a regression test that fails on the previous code.

| ID | Impact | Invalid state / transition | How it was reachable | Fix | Tests |
|---|---|---|---|---|---|
| R1 | **High**: lost update across devices | A game or drill marked `synced:true` while the stored version was never pushed | `flush` read unsynced games, POSTed them, then marked every acked id synced. A move, game end, resignation, tombstone or drill review saved during the request was flagged synced and never sent. A game that ended during a flush stayed "active" on other devices and out of the rating. | `markSynced`: only the pushed `updatedAt` is marked | `core/sync.test.ts` |
| R2 | **High** (large histories): rows never delivered | Pull cursor past rows the device never received | Games/drills cursor was `server_ts` with `server_ts > since` and a page limit. A push writes all its rows with one timestamp; a page boundary inside that group skipped the rest forever (600 games → 500 pulled; 1200 drills → 1000). Reachable after a chess.com import or on a new device. | Composite cursor `(server_ts, id)`, legacy cursors still accepted | `server/src/app.test.ts` "paged pull …" |
| R3 | **Medium**: one run corrupts another | Run B's record holding run A's index or puzzle; run B deleted by run A's completion; attempts tagged with the wrong run | `savePuzzleRecord`, `advanceRun`, `endRun` wrote `sessions['learn']` without checking the run, and `commitAttempt` took `runId` from whatever record was current. Two tabs (one left on /session) or a late callback did it. Also: after a pack rebuild, dropping a puzzle before the current one shifted the index and skipped a puzzle. | Writes scoped by `runId` (`updateRun`), run passed to the attempt as input, index recomputed by identity | `core/runStore.test.ts`, `core/store.test.ts`, `machines/run.test.ts` |
| R4 | **Medium**: data never synced | Events present locally, absent from the server and outbox | `importProgress` wrote events only. A restored backup stayed on one device. | Imported events also go to the outbox | `core/sync.test.ts`, `core/store.test.ts` |
| R5 | **Low**: stuck or wrong lifecycle | (a) sync enabled while signed out; (b) `redirecting` forever after navigating to `undefined`; (c) app-wide session query dead | (a) `bindOwner(...).then(ENABLE)` landed after auth had moved on. (b) the sign-in response was used without checking status or URL. (c) `loadSession` deleted an unsupported record inside a liveQuery → `ReadOnlyError`, so Home and Session stopped seeing runs until reload. | (a) `bindThenEnable` with abort; (b) failed sign-in → `signedOut`; (c) read-only `readSession` for live queries | `machines/auth.test.ts`, `core/store.test.ts` |

Checked and not reachable: a `solution` verdict for a non-solution spelling (`pipeline/judge.py`
emits it only for the solution move itself, so `replay` never sees a solution-equivalent alternative); a reply landing
after the page was left (delays die with the actor); double submit (attemptId idempotency); stale
engine results (request ids).
