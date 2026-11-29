import EvalChart from '../components/EvalChart'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { Chess } from 'chess.js'
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Key } from '@lichess-org/chessground/types'
import Board from '../components/Board'
import { SectionLabel } from '../components/common'
import { useConfirm } from '../components/Confirm'
import { LEVELS } from '../machines/vsComputer'
import { activeGame, db, getGame, listGames, saveGame, useLive, type GameAnalysis } from '../core/store'
import { suggestLevel } from '../lib/coach'
import { explainMistake } from '../lib/explain'
import { findMistakes, isCurrent, type PositionEval } from '../lib/mistakes'
import { analyseGame } from '../lib/analysis'
import { motifOf, THEMES } from '../lib/motifs'
import Practise from '../components/Practise'
import { lessonAt, written } from '../lib/review'
import { explainWithCoach, onJump, reviewWithCoach, setReviewFocus } from '../lib/coachBus'
import { useAi } from '../lib/useAi'
import Drill from '../components/Drill'
import { LearnBoard, LearnSide } from '../components/LearnFromGame'
import { useLearn } from '../lib/learn'
import { recordDrill } from '../lib/drills'
import { CLASS_INFO, PHRASE, classifyGame, keyMoments, summary, winPct, type Classified, type MoveClass } from '../lib/classify'
import { openingOf } from '../lib/openings'
import { tcLabel, type GameRecord } from '@shared/game'

export default function GameReview() {
  const { gameId } = useParams({ from: '/play/$gameId' })
  const game = useLive(() => getGame(gameId), [gameId], undefined as GameRecord | null | undefined)
  if (game === undefined) return null
  if (!game) return <div className="mx-auto mt-16 max-w-md panel p-6">Game not found. <Link to="/play" className="underline">Back to Play</Link></div>
  return <Review game={game} />
}

/** Cached analysis of this game, computing it on first view. */
function useAnalysis(game: GameRecord) {
  // undefined = still loading, null = not analysed yet (distinct on purpose)
  const cached = useLive(async () => (await db.analysis.get(game.gameId)) ?? null, [game.gameId], undefined as GameAnalysis | null | undefined)
  const [live, setLive] = useState<(PositionEval | null)[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  const done = isCurrent(cached, game)
  const loaded = cached !== undefined
  useEffect(() => {
    if (!loaded || done) return
    const abort = new AbortController()
    setFailed(null)
    analyseGame(game, abort.signal, setLive).catch((e) => { if (!abort.signal.aborted) setFailed(String(e?.message ?? e)) })
    return () => abort.abort()
    // keyed on identity + length: a sync touching the record must not restart the analysis
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, done, game.gameId, game.moves.length])
  return { positions: done ? cached!.positions : live, failed: done ? null : failed }
}

function Review({ game }: { game: GameRecord }) {
  const nav = useNavigate()
  const ask = useConfirm()
  const { positions, failed } = useAnalysis(game)
  const ai = useAi()
  const [ply, setPly] = useState(game.moves.length)
  const [copied, setCopied] = useState(false)
  // stepping through an engine line on the board, instead of the game
  const [line, setLine] = useState<{ ply: number; kind: 'punished' | 'better'; step: number } | null>(null)
  const [guided, setGuided] = useState<number | null>(null) // index into the key moments
  const [retry, setRetry] = useState<number | null>(null) // ply of a mistake being solved again
  const frames = useMemo(() => {
    const g = new Chess(game.initialFen)
    const out: { fen: string; san?: string; last?: [string, string] }[] = [{ fen: g.fen() }]
    for (const u of game.moves) { const m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); out.push({ fen: g.fen(), san: m.san, last: [m.from, m.to] }) }
    return out
  }, [game])
  const analysed = positions.length >= frames.length
  const classified = useMemo(() => (analysed ? classifyGame(game, positions) : []), [analysed, game, positions])
  const byPly = new Map(classified.map((m) => [m.ply, m]))
  const sum = summary(classified)
  const moments = keyMoments(classified, game.color)
  const opening = useMemo(() => openingOf(frames.slice(1).map((f) => f.san!)), [frames])

  const go = (i: number) => { setLine(null); setRetry(null); setPly(i) }
  const goMoment = (k: number) => { setGuided(k); go(moments[k].ply + 1) }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || retry !== null) return // typing to the coach, or solving
      if (line && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return setLine({ ...line, step: Math.max(0, Math.min(8, line.step + (e.key === 'ArrowLeft' ? -1 : 1))) })
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, p - 1))
      if (e.key === 'ArrowRight') setPly((p) => Math.min(frames.length - 1, p + 1))
      if (e.key === 'Home') setPly(0)
      if (e.key === 'End') setPly(frames.length - 1)
    }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }, [frames.length, line, retry])

  const issues = findMistakes(game, positions).map((m) => ({ ...m, why: explainMistake(m.facts), motif: motifOf(m.facts) }))
  // default: learn from the game (replay your mistakes); the full analysis is one click away
  const learn = useLearn(analysed ? issues : [])
  const [full, setFull] = useState(false)
  const learning = analysed && !full && learn.moments.length > 0
  const current = ply > 0 ? byPly.get(ply - 1) : undefined
  const issue = issues.find((x) => x.i === ply - 1)
  const lesson = issue ? lessonAt(game, positions, issue.i) : null
  const open = line && lesson && line.ply === lesson.ply ? { ...line, frames: lesson[line.kind].frames } : null
  const shown = open ? open.frames[Math.min(open.step, open.frames.length - 1)] : null
  const badge = useMemo<DrawShape[]>(() => {
    if (!current || shown) return []
    const info = CLASS_INFO[current.cls]
    return [{ orig: current.to as Key, customSvg: { html: `<g><circle cx="80" cy="20" r="17" fill="${info.color}" stroke="#0b0b0c" stroke-width="3"/><text x="80" y="27" text-anchor="middle" font-size="20" font-weight="700" font-family="monospace" fill="#0b0b0c">${info.sym}</text></g>` } }]
  }, [current, shown])
  // evaluation bar: the shown position, from your side
  const pov = game.color === 'white' ? 1 : -1
  const evalNow = positions[ply] ? pov * positions[ply]!.cp : ply === frames.length - 1 && new Chess(frames[ply].fen).isCheckmate() ? (game.result?.winner === game.color ? 1000 : -1000) : null
  const drillOf = (i: number) => ({ fen: frames[i].fen, played: game.moves[i], best: positions[i]!.best, bestCp: pov * positions[i]!.cp,
    drop: Math.round(issues.find((x) => x.i === i)?.drop ?? 0), theme: issues.find((x) => x.i === i)?.motif?.theme ?? null })

  const foe = game.source ? game.opponent?.name ?? 'Opponent' : 'Stockfish'
  const res = game.result?.winner === null ? 'Draw' : game.result?.winner === game.color ? 'You won' : `${foe} won`
  const level = LEVELS.find((l) => l.n === game.level)
  const pgn = useMemo(() => {
    const date = (game.endedAt ?? game.updatedAt).slice(0, 10).replace(/-/g, '.')
    const you = 'You', sf = game.source ? foe : `Stockfish (level ${game.level})`
    const result = game.result?.winner === null ? '1/2-1/2' : game.result?.winner === 'white' ? '1-0' : game.result?.winner === 'black' ? '0-1' : '*'
    const head = [`[Event "${game.source ? 'Imported from chess.com' : 'Open Chess Trainer vs computer'}"]`, `[Date "${date}"]`, `[White "${game.color === 'white' ? you : sf}"]`, `[Black "${game.color === 'black' ? you : sf}"]`,
      `[Result "${result}"]`, `[TimeControl "${game.timeControl ? `${game.timeControl.baseMs / 1000}+${game.timeControl.incMs / 1000}` : '-'}"]`,
      ...(game.initialFen !== new Chess().fen() ? [`[SetUp "1"]`, `[FEN "${game.initialFen}"]`] : [])]
    const g = new Chess(game.initialFen)
    game.moves.forEach((u) => g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }))
    return `${head.join('\n')}\n\n${g.pgn({ maxWidth: 80 }).split('\n\n').pop()} ${result}\n`
  }, [game, foe])

  async function playOnFrom(i: number) {
    const fen = frames[i].fen
    const g: GameRecord = { gameId: crypto.randomUUID(), schemaVersion: 2, status: 'active', color: game.color, level: game.source ? suggestLevel(await listGames()).level : game.level, initialFen: fen, timeControl: null, clocks: null,
      moves: [], result: null, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), endedAt: null }
    const cur = await activeGame()
    if (cur && cur.moves.length > 0 && !(await ask({ title: 'Play on from this position?', body: 'You have a game in progress. Starting here abandons it, and it counts as a loss.', confirm: 'Abandon and play', danger: true }))) return
    if (cur) await saveGame({ ...cur, status: 'abandoned', result: { winner: cur.color === 'white' ? 'black' : 'white', reason: 'abandoned' }, endedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    await saveGame(g)
    nav({ to: '/play' })
  }
  // your mistake on screen (findMistakes lists only your moves), for the coach's "why was it a mistake?"
  useEffect(() => { setReviewFocus(issue ? { gameId: game.gameId, ply: issue.i, label: label(issue.i) } : null) })
  useEffect(() => () => setReviewFocus(null), [])
  useEffect(() => onJump((id, p) => { if (id === game.gameId) { setGuided(null); go(p) } }), [game.gameId])
  const label = (i: number) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${frames[i + 1].san}`
  const mine = (c?: Classified) => !!c && c.side === game.color

  if (learning) return (
    <div className="grid grid-cols-[minmax(0,1fr)] h-[calc(100dvh-var(--topbar)-56px)] min-h-0 grid-rows-[minmax(0,1fr)_auto] md:h-[calc(100dvh-var(--topbar))] md:grid-cols-[minmax(0,1fr)_minmax(300px,360px)] md:grid-rows-1">
      <div className="flex min-h-0 flex-col items-center justify-start overflow-y-auto p-3 md:justify-center md:p-6">
        <LearnBoard game={game} positions={positions} learn={learn} sans={frames.slice(1).map((f) => f.san!)} onFullAnalysis={() => setFull(true)} />
      </div>
      <aside className="max-h-[22dvh] min-h-0 overflow-y-auto border-t border-line p-4 md:max-h-none md:border-l md:border-t-0 md:p-5">
        <LearnSide game={game} learn={learn} sans={frames.slice(1).map((f) => f.san!)} opponent={game.source ? `${foe} (${game.opponent?.rating ?? '?'})` : `Stockfish level ${game.level}`} onFullAnalysis={() => setFull(true)} />
      </aside>
    </div>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] h-[calc(100dvh-var(--topbar)-56px)] min-h-0 grid-rows-[auto_minmax(0,1fr)] md:h-[calc(100dvh-var(--topbar))] md:grid-cols-[minmax(0,1fr)_minmax(340px,420px)] md:grid-rows-1">
      <div className="flex min-h-0 flex-col items-center justify-center gap-2 p-3 md:p-6">
        {retry !== null && positions[retry] ? (
          <Drill key={retry} drill={drillOf(retry)} context={`Retry · ${label(retry)}`} onResult={(ok) => void recordDrill(`${game.gameId}:${retry}`, ok)} onNext={() => setRetry(null)} nextLabel="Back to the game" />
        ) : (
          <>
            {current && (
              <div className="w-full max-w-2xl border px-3 py-2 text-[13px]" style={{ borderColor: CLASS_INFO[current.cls].color }} aria-live="polite">
                <div className="flex items-baseline justify-between gap-3">
                  <span><span className="pixel" style={{ color: CLASS_INFO[current.cls].color }}>{CLASS_INFO[current.cls].sym}</span> <b>{label(current.ply)}</b> {mine(current) ? '' : `(${game.source ? foe : 'Stockfish'}) `}is {PHRASE[current.cls]}</span>
                  {evalNow !== null && <span className="pixel text-muted">{evalNow >= 1000 ? 'mate' : evalNow <= -1000 ? '−mate' : `${evalNow >= 0 ? '+' : '−'}${Math.abs(evalNow / 100).toFixed(1)}`}</span>}
                </div>
                {(current.note || (issue && mine(current)) || (current.cls === 'book' && opening)) && (
                  <div className="mt-1 font-sans text-ink/90">{issue && mine(current) ? issue.why : current.note ?? opening?.name}</div>
                )}
                {issue && mine(current) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="btn btn-primary !px-2 !py-1 !text-[11px]" onClick={() => setRetry(issue.i)}>↻ find the better move</button>
                    {lesson && (['punished', 'better'] as const).map((kind) => (
                      <button key={kind} className={`btn !px-2 !py-1 !text-[11px] ${open?.kind === kind ? 'btn-primary' : ''}`} onClick={() => setLine({ ply: lesson.ply, kind, step: 1 })}>▸ {kind === 'punished' ? 'what it allows' : 'the better line'}</button>
                    ))}
                    {ai?.enabled && <button className="btn !px-2 !py-1 !text-[11px]" onClick={() => explainWithCoach(game.gameId, issue.i, label(issue.i))}>♞ why?</button>}
                  </div>
                )}
                {open && lesson && <div className="mt-1 text-muted">{written(lesson[open.kind])}</div>}
              </div>
            )}
            <div className="h-[min(52dvh,calc(100vw-16px))] w-full min-h-0 md:h-[calc(100%-150px)]">
              <Board fen={shown ? shown.fen : frames[ply].fen} orientation={game.color} interactive={false} lastMove={shown ? shown.last : frames[ply].last} shapes={badge}
                evalPct={shown || evalNow === null ? null : winPct(evalNow)} />
            </div>
            {open ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button className="btn" onClick={() => setLine({ ...open, step: Math.max(0, open.step - 1) })} aria-label="Previous move of the line">←</button>
                <span className="pixel px-1 text-[14px]">{open.step}/{open.frames.length - 1}</span>
                <button className="btn" onClick={() => setLine({ ...open, step: Math.min(open.frames.length - 1, open.step + 1) })} aria-label="Next move of the line">→</button>
                <button className="btn" onClick={() => setLine(null)}>× back to game</button>
              </div>
            ) : guided !== null ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button className="btn" disabled={guided === 0} onClick={() => goMoment(guided - 1)}>← previous</button>
                <span className="label">key moment {guided + 1}/{moments.length}</span>
                {guided + 1 < moments.length ? <button className="btn btn-primary" onClick={() => goMoment(guided + 1)}>Next →</button>
                  : <button className="btn btn-primary" onClick={() => { setGuided(null); go(frames.length - 1) }}>Finish</button>}
                <button className="btn btn-ghost" onClick={() => setGuided(null)}>× free view</button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button className="btn" onClick={() => go(0)} aria-label="Start">⏮</button>
                <button className="btn" onClick={() => go(Math.max(0, ply - 1))} aria-label="Previous">←</button>
                <MoveJump game={game} ply={ply} san={frames[ply].san} onJump={go} />
                <button className="btn" onClick={() => go(Math.min(frames.length - 1, ply + 1))} aria-label="Next">→</button>
                <button className="btn" onClick={() => go(frames.length - 1)} aria-label="End">⏭</button>
              </div>
            )}
          </>
        )}
      </div>
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto border-t border-line p-4 md:border-l md:border-t-0 md:p-5">
        <div className="flex items-center justify-between gap-3"><Link to="/play" className="label hover:text-ink">← play</Link>
          {learn.moments.length > 0 && <button className="label !text-accent hover:!text-ink" onClick={() => setFull(false)}>← learn from this game</button>}</div>
        <div className="text-[18px] font-semibold tracking-[.04em]">&gt; {res.toUpperCase()} · {game.result?.reason}</div>
        <div className="label">{game.source ? `${game.source} · vs ${foe} (${game.opponent?.rating ?? '?'})` : `Level ${game.level} ${level?.label}`} · {tcLabel(game.timeControl)} · you played {game.color} · {new Date(game.endedAt ?? game.updatedAt).toLocaleString()}{opening ? ` · ${opening.name}` : ''}</div>

        <SectionLabel n="01">Report {analysed ? '' : `· analysing ${positions.length}/${frames.length}`}</SectionLabel>
        {analysed ? (
          <div className="panel p-3 text-[12px]">
            <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-4 gap-y-1">
              <span className="label">Accuracy</span><span className="pixel text-[22px]">{sum[game.color].accuracy ?? '—'}</span><span className="pixel text-[22px] text-muted">{sum[game.color === 'white' ? 'black' : 'white'].accuracy ?? '—'}</span>
              <span /><span className="label">you</span><span className="label">{game.source ? 'them' : 'engine'}</span>
              {(Object.keys(CLASS_INFO) as MoveClass[]).map((c) => (
                <Fragment key={c}>
                  <span><span className="pixel inline-block w-6" style={{ color: CLASS_INFO[c].color }}>{CLASS_INFO[c].sym}</span>{CLASS_INFO[c].label}</span>
                  <span className="text-right">{sum[game.color].counts[c]}</span><span className="text-right text-muted">{sum[game.color === 'white' ? 'black' : 'white'].counts[c]}</span>
                </Fragment>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-faint">Accuracy: this app's formula (win chance kept per move), not chess.com's.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {moments.length > 0 && <button className="btn btn-primary" onClick={() => goMoment(0)}>▸ Guided review · {moments.length} key moment{moments.length > 1 ? 's' : ''}</button>}
              {ai?.enabled && <button className="btn" onClick={() => reviewWithCoach(game.gameId)}>♞ Review with coach</button>}
            </div>
          </div>
        ) : failed
          ? <p className="text-[12px] text-bad" role="alert">[x] Stockfish could not run in this browser ({failed}). Nothing was analysed; reload the page to try again.</p>
          : <p className="text-[12px] text-muted">Stockfish is analysing every position (about 20 s).</p>}

        <SectionLabel n="02">Who was winning</SectionLabel>
        <EvalChart positions={positions} sans={frames.slice(1).map((f) => f.san ?? "")} color={game.color} ply={ply} issues={issues} onJump={go} />

        <SectionLabel n="03">Your mistakes</SectionLabel>
        {analysed && issues.length === 0 && <p className="text-[12px] text-good">[ok] No mistakes above 1.2 pawns. Well played.</p>}
        <ul className="space-y-2">
          {issues.map((x) => (
            <li key={x.i} className={`border p-2 text-[12px] ${issue?.i === x.i ? 'border-accent' : 'border-line'}`}>
              <button className="w-full text-left" onClick={() => go(x.i + 1)}>
                <span className={x.kind === 'blunder' ? 'text-bad' : 'text-info'}>[{x.kind === 'blunder' ? '??' : '?'}] {label(x.i)}</span>
                <span className="text-muted"> · −{(x.drop / 100).toFixed(1)}</span>
                <div className="mt-1 font-sans text-[13px] text-ink/90">{x.why}</div>
              </button>
              <div className="mt-1 flex flex-wrap gap-3">
                <button className="label !text-accent hover:!text-ink" onClick={() => { go(x.i + 1); setRetry(x.i) }}>↻ find the better move</button>
                {ai?.enabled && <button className="label hover:!text-ink" onClick={() => { go(x.i + 1); explainWithCoach(game.gameId, x.i, label(x.i)) }}>♞ why?</button>}
                <button className="label hover:text-ink" onClick={() => playOnFrom(x.i)}>▶ play on from here</button>
              </div>
              {x.motif && THEMES[x.motif.theme].chapter !== null && <div className="mt-2"><Practise chapter={THEMES[x.motif.theme].chapter!} /></div>}
            </li>
          ))}
        </ul>

        <details className="border-t border-line pt-2">
          <summary className="label cursor-pointer select-none py-1 hover:text-ink">▸ All moves · PGN</summary>
        <ol className="mt-2 grid grid-cols-[2.5em_1fr_1fr] gap-x-2 text-[13px]">
          {Array.from({ length: Math.ceil(game.moves.length / 2) }, (_, r) => (
            <li key={r} className="contents">
              <span className="text-faint">{r + 1}.</span>
              {[2 * r + 1, 2 * r + 2].map((p) => {
                const c = byPly.get(p - 1)
                const flag = c && !['best', 'good', 'book'].includes(c.cls)
                return frames[p] ? (
                  <button key={p} onClick={() => go(p)} className={`text-left ${ply === p ? 'bg-accent px-1 text-accent-ink' : ''}`}>
                    {frames[p].san}{flag && <span className="pixel ml-1 text-[11px]" style={{ color: ply === p ? undefined : CLASS_INFO[c.cls].color }}>{CLASS_INFO[c.cls].sym}</span>}
                  </button>
                ) : <span key={p} />
              })}
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" onClick={async () => { await navigator.clipboard.writeText(pgn); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>{copied ? 'Copied' : 'Copy PGN'}</button>
          <button className="btn" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' })); a.download = `game-${game.gameId.slice(0, 8)}.pgn`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000) }}>Download PGN</button>
        </div>
        </details>
        <Link to="/play" className="btn btn-primary mt-auto self-start">New game</Link>
      </aside>
    </div>
  )
}

/** "move [21] / 23 · 21.Ng2": counts full moves like the text does; type a number to go to your move. */
function MoveJump({ game, ply, san, onJump }: { game: GameRecord; ply: number; san?: string; onJump: (ply: number) => void }) {
  const [, turn, , , , start] = game.initialFen.split(' ')
  const offset = turn === 'b' ? 1 : 0
  const first = Number(start)
  const numberOf = (p: number) => first + Math.floor((p - 1 + offset) / 2)
  const last = numberOf(Math.max(1, game.moves.length))
  const current = ply ? numberOf(ply) : null
  const [draft, setDraft] = useState<string | null>(null)

  function jump(value: string) {
    setDraft(value)
    const n = Number(value)
    if (!Number.isInteger(n) || n < first || n > last) return
    const plies = game.moves.map((_, i) => i + 1).filter((p) => numberOf(p) === n)
    const yours = plies.find((p) => ((p - 1 + offset) % 2 === 0) === (game.color === 'white'))
    onJump(yours ?? plies[0])
  }
  return (
    <span className="flex items-center gap-1.5 px-1 text-[12px]">
      <label className="label" htmlFor="move-jump">move</label>
      <input id="move-jump" className="pixel w-12 border border-line-strong bg-bg py-1 text-center text-[14px]" inputMode="numeric" value={draft ?? current ?? ''} placeholder="–"
        onChange={(e) => jump(e.target.value.replace(/\D/g, ''))} onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      <span className="text-muted">/ {last}</span>
      <span className="min-w-[5.5em] text-ink">{current ? `${current}${(ply - 1 + offset) % 2 ? '…' : '.'}${san}` : 'start'}</span>
    </span>
  )
}
