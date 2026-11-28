/**
 * The default way to review a game: replay each moment that cost you, as a puzzle, then one takeaway.
 * Everything else (report, chart, all moves) is in the full analysis.
 */
import { Link } from '@tanstack/react-router'
import type { GameRecord } from '@shared/game'
import Drill from './Drill'
import Practise from './Practise'
import { recordDrill } from '../lib/drills'
import type { PositionEval } from '../lib/mistakes'
import { THEMES, type Motif } from '../lib/motifs'
import type { useLearn } from '../lib/learn'
import { lessonAt, written } from '../lib/review'

const label = (i: number) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}`

/** Left: the puzzle for the current moment, or the takeaway at the end. */
export function LearnBoard({ game, positions, learn, sans, onFullAnalysis }: {
  game: GameRecord; positions: (PositionEval | null)[]; learn: ReturnType<typeof useLearn>; sans: string[]; onFullAnalysis: () => void
}) {
  const { moments, step, setStep, results, setResults } = learn
  const pov = game.color === 'white' ? 1 : -1
  if (step >= moments.length) {
    const found = Object.values(results).filter((r) => r === 'found').length
    const themes = moments.map((m) => m.motif).filter((m): m is Motif => !!m)
    const counts = themes.reduce<Record<string, number>>((a, m) => { a[m.theme] = (a[m.theme] ?? 0) + 1; return a }, {})
    const [top, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? []
    const theme = top && n >= 2 ? THEMES[top as keyof typeof THEMES] : null // one mistake is not a pattern
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 p-2 text-[14px]">
        <div className="label">Review complete</div>
        <div><span className="pixel text-[40px] leading-none">{found}/{moments.length}</span> <span className="text-muted">found on the first try</span></div>
        {theme ? (
          <div className="panel p-4">
            <div className="label mb-1">Your pattern in this game</div>
            <div className="text-[16px]">{theme.name} <span className="text-muted">· {n} of {moments.length} moments</span></div>
            <p className="mt-2 font-sans text-[13px] text-muted">Before every move: what can my opponent take, and what does their last move threaten?</p>
            {theme.chapter !== null && <div className="mt-3"><Practise chapter={theme.chapter} className="btn btn-primary !py-1.5 !text-[11px]" /></div>}
          </div>
        ) : <p className="font-sans text-[13px] text-muted">These mistakes don't share one clear pattern. Before every move: what can my opponent take, and what does their last move threaten?</p>}
        <p className="text-[12px] text-muted">The ones you missed come back in <Link to="/drills" className="underline">Drills</Link> tomorrow.</p>
        <div className="flex flex-wrap gap-2">
          <Link to="/play" className="btn btn-primary">Play another game</Link>
          <button className="btn" onClick={() => { setResults({}); setStep(0) }}>Replay these moments</button>
          <button className="btn btn-ghost" onClick={onFullAnalysis}>Full analysis</button>
        </div>
      </div>
    )
  }
  const m = moments[step]
  const lesson = lessonAt(game, positions, m.i)
  const reply = m.i + 1 < sans.length ? `${label(m.i + 1)}${sans[m.i + 1]}` : null
  return (
    <Drill key={m.i} drill={{ fen: m.facts.fenBefore, played: game.moves[m.i], best: m.best, bestCp: pov * positions[m.i]!.cp, drop: Math.round(m.drop), theme: m.motif?.theme ?? null }}
      context={`Moment ${step + 1} of ${moments.length} · move ${label(m.i)}${sans[m.i]}`}
      onResult={(ok) => { setResults((r) => ({ ...r, [m.i]: ok ? 'found' : 'missed' })); void recordDrill(`${game.gameId}:${m.i}`, ok) }}
      explain={<>
        {/* "Better was X" only repeats the line above: then just say how the game went */}
        <div><b>What happened:</b> {/^(Better was|A clearly weaker move)/.test(m.why) ? '' : `${m.why} `}{reply ? `The game went ${label(m.i)}${sans[m.i]} ${reply}.` : ''}</div>
        {lesson && <div className="mt-1 text-muted">Better: {written(lesson.better)}</div>}
      </>}
      onNext={() => setStep(step + 1)} nextLabel={step + 1 < moments.length ? 'Next moment →' : 'See the takeaway →'} />
  )
}

/** Right: where you are in the review. */
export function LearnSide({ game, learn, sans, opponent, onFullAnalysis }: {
  game: GameRecord; learn: ReturnType<typeof useLearn>; sans: string[]; opponent: string; onFullAnalysis: () => void
}) {
  const { moments, step, setStep, results } = learn
  const outcome = game.result?.winner === null ? 'Draw' : game.result?.winner === game.color ? 'You won' : 'You lost'
  return (
    <div className="flex flex-col gap-4">
      <Link to="/play" className="label hover:text-ink">← play</Link>
      <div>
        <div className="text-[18px] font-semibold">{outcome} <span className="text-muted">· {game.result?.reason}</span></div>
        <div className="label mt-1">vs {opponent}</div>
      </div>
      <p className="font-sans text-[14px] leading-relaxed">
        {moments.length} moment{moments.length > 1 ? 's' : ''} cost you the most in this game. Replay each one: find the move you should have played.
      </p>
      <ol className="space-y-1.5">
        {moments.map((m, k) => {
          const r = results[m.i]
          return (
            <li key={m.i}>
              <button onClick={() => setStep(k)} className={`flex w-full items-center justify-between border px-3 py-2 text-left text-[13px] ${k === step ? 'border-accent' : 'border-line hover:border-ink'}`}>
                <span><span className="text-faint">{k + 1}.</span> {label(m.i)}{sans[m.i]}</span>
                <span className={r === 'found' ? 'text-good' : r === 'missed' ? 'text-bad' : 'text-faint'}>{r === 'found' ? '✓ found' : r === 'missed' ? '✗ missed' : `−${(m.drop / 100).toFixed(1)}`}</span>
              </button>
            </li>
          )
        })}
        <li><button onClick={() => setStep(moments.length)} className={`w-full border px-3 py-2 text-left text-[13px] ${step >= moments.length ? 'border-accent' : 'border-line hover:border-ink'}`}><span className="text-faint">→</span> Takeaway</button></li>
      </ol>
      <button className="label self-start hover:text-ink" onClick={onFullAnalysis}>Full analysis: report, chart, all moves →</button>
    </div>
  )
}
