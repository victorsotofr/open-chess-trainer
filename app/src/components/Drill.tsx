/**
 * "Find a better move" on a position from one of your games. The engine judges your move
 * (within 0.6 pawns of its best counts); only the first try is recorded.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Chess } from 'chess.js'
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Key } from '@lichess-org/chessground/types'
import Board from './Board'
import { createJudge, type Judge } from '../lib/judge'
import { judgeMove, sanOf } from '../lib/drills'
import { THEMES, type ThemeId } from '../lib/motifs'
import type { DrillRecord } from '@shared/drills'

type Phase = 'solve' | 'checking' | 'right' | 'wrong' | 'shown' | 'unchecked'

export default function Drill({ drill, context, onResult, onNext, nextLabel = 'Next', explain }: {
  drill: Pick<DrillRecord, 'fen' | 'played' | 'best' | 'bestCp' | 'drop' | 'theme'>
  context?: string
  onResult: (solved: boolean) => void
  onNext?: () => void
  nextLabel?: string
  /** shown once the answer is known: what happened in the game and why */
  explain?: ReactNode
}) {
  const judge = useRef<Judge | null>(null)
  useEffect(() => { judge.current = createJudge(); return () => judge.current?.stop() }, [])
  const [phase, setPhase] = useState<Phase>('solve')
  const [tried, setTried] = useState<{ uci: string; san: string } | null>(null)
  const [fen, setFen] = useState(drill.fen)
  const reported = useRef(false)
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null)
  const you = new Chess(drill.fen).turn() === 'w' ? 'white' : 'black'
  const playedSan = sanOf(drill.fen, drill.played)
  const bestSan = sanOf(drill.fen, drill.best)

  async function attempt(uci: string) {
    const g = new Chess(drill.fen)
    const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
    setFen(g.fen()); setTried({ uci, san: m.san }); setPhase('checking')
    let ok = judgeMove(drill, uci, null)
    if (ok === null && g.isCheckmate()) ok = true
    else if (ok === null && g.isGameOver()) ok = judgeMove(drill, uci, 0)
    else if (ok === null) {
      // the engine could not run: say so and record nothing (never a guessed verdict)
      try { ok = judgeMove(drill, uci, (await judge.current!.evaluate(g.fen())).cp) } catch { setPhase('unchecked'); return }
    }
    if (!reported.current) { reported.current = true; onResult(!!ok) }
    setPhase(ok ? 'right' : 'wrong')
  }
  function onMove(from: string, to: string) {
    const p = new Chess(drill.fen).get(from as never)
    if (p?.type === 'p' && (to[1] === '8' || to[1] === '1')) { setPromo({ from, to }); return }
    void attempt(from + to)
  }
  // once revealed: your game move in red, the better one in green
  const shapes = useMemo<DrawShape[]>(() => [
    ...(phase === 'shown' ? [{ orig: drill.played.slice(0, 2) as Key, dest: drill.played.slice(2, 4) as Key, brush: 'red' }] : []),
    ...(phase === 'shown' || phase === 'right' ? [{ orig: drill.best.slice(0, 2) as Key, dest: drill.best.slice(2, 4) as Key, brush: 'green' }] : []),
  ], [phase, drill.best, drill.played])
  const theme = drill.theme && drill.theme in THEMES ? THEMES[drill.theme as ThemeId] : null

  return (
    <div className="flex h-full min-h-0 w-full flex-col items-center gap-3">
      <div className="w-full max-w-xl text-[13px]">
        {context && <div className="label mb-1">{context}</div>}
        <div><span className="text-accent">&gt;</span> {you === 'white' ? '□ White' : '■ Black'} to move. In the game you played <b>{playedSan}</b>, which lost about {(drill.drop / 100).toFixed(1)} pawns. Find a better move.</div>
      </div>
      <div className="min-h-0 w-full flex-1">
        <Board fen={phase === 'shown' ? drill.fen : fen} orientation={you} interactive={phase === 'solve'} onMove={onMove} shapes={shapes}
          flash={tried && (phase === 'right' || phase === 'wrong') ? { square: tried.uci.slice(2, 4), tone: phase === 'right' ? 'good' : 'bad', key: tried.uci.length } : null} />
      </div>
      {promo && (
        <div className="flex gap-2">{(['q', 'r', 'b', 'n'] as const).map((p) => <button key={p} className="btn text-[20px]" onClick={() => { const x = promo; setPromo(null); void attempt(x.from + x.to + p) }}>{{ q: '♛', r: '♜', b: '♝', n: '♞' }[p]}</button>)}</div>
      )}
      <div className="w-full max-w-xl text-[13px]" aria-live="polite">
        {phase === 'checking' && <div className="label">&gt; checking {tried?.san} with Stockfish…</div>}
        {phase === 'right' && <div className="text-good">[ok] {tried?.san} works{tried?.uci !== drill.best ? ` (the engine's choice was ${bestSan})` : ''}.{theme ? ` Theme: ${theme.name}.` : ''}</div>}
        {phase === 'wrong' && <div className="text-bad">[x] {tried?.san} {tried?.uci === drill.played ? 'is the move you played.' : 'still loses too much.'}</div>}
        {phase === 'unchecked' && <div className="text-info">[i] {tried?.san} could not be checked: Stockfish did not run in this browser. Nothing was recorded.</div>}
        {phase === 'shown' && <div>The better move: <b className="text-good">{bestSan}</b> (green). Your move in red.{theme ? ` Theme: ${theme.name}.` : ''}</div>}
        {explain && phase !== 'solve' && phase !== 'checking' && <div className="mt-2 border-l-2 border-line-strong pl-3 font-sans text-ink/90">{explain}</div>}
        <div className="mt-2 flex flex-wrap gap-2">
          {(phase === 'wrong' || phase === 'unchecked') && <button className="btn" onClick={() => { setFen(drill.fen); setTried(null); setPhase('solve') }}>Try again</button>}
          {(phase === 'wrong' || phase === 'solve') && <button className="btn" onClick={() => { if (!reported.current) { reported.current = true; onResult(false) } setPhase('shown') }}>Show the move</button>}
          {onNext && phase !== 'solve' && phase !== 'checking' && <button className="btn btn-primary" onClick={onNext}>{nextLabel}</button>}
        </div>
      </div>
    </div>
  )
}
