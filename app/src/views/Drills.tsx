import { useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { PAGE, PageHeader, SectionLabel } from '../components/common'
import Drill from '../components/Drill'
import { useApp } from '../app/data'
import { db, listDrills, listGames, useLive, type GameAnalysis } from '../core/store'
import { analyseGame } from '../lib/analysis'
import { drillsForGame, recordDrill } from '../lib/drills'
import { isCurrent } from '../lib/mistakes'
import { THEMES, type ThemeId } from '../lib/motifs'
import { isDrillDue, type DrillRecord } from '@shared/drills'
import { INTERVALS } from '@shared/progress'
import type { GameRecord } from '@shared/game'

/** Your game mistakes, due today, solved again until they stick. */
export default function Drills() {
  const app = useApp()
  const drills = useLive(() => listDrills(), [], [] as DrillRecord[])
  const games = useLive(() => listGames(), [], [] as GameRecord[])
  const analyses = useLive(() => db.analysis.toArray(), [], [] as GameAnalysis[])
  const [queue, setQueue] = useState<string[] | null>(null)
  const [i, setI] = useState(0)
  const [score, setScore] = useState({ solved: 0, failed: 0 })
  const byId = useMemo(() => new Map(drills.map((d) => [d.drillId, d])), [drills])
  const due = drills.filter((d) => isDrillDue(d, app.today)).sort((a, b) => b.drop - a.drop)
  const finished = games.filter((g) => g.status === 'finished' || g.status === 'abandoned')
  const analysed = new Set(analyses.filter((a) => { const g = finished.find((x) => x.gameId === a.gameId); return g && isCurrent(a, g) }).map((a) => a.gameId))
  const pending = finished.filter((g) => g.moves.length >= 8 && !analysed.has(g.gameId))

  // games analysed before drills existed: create their drills once
  useEffect(() => {
    for (const a of analyses) { const g = finished.find((x) => x.gameId === a.gameId); if (g && isCurrent(a, g)) void drillsForGame(g, a.positions) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analyses.length, finished.length])

  if (queue) {
    const d = byId.get(queue[i])
    const g = d && games.find((x) => x.gameId === d.gameId)
    if (!d || i >= queue.length) return (
      <div className={PAGE}>
        <PageHeader title="DRILLS" sub="Session complete." />
        <div className="panel p-6 text-[13px]"><span className="pixel text-[34px]">{score.solved}/{score.solved + score.failed}</span> found on the first try. Missed ones come back tomorrow.
          <div className="mt-4 flex gap-2"><button className="btn btn-primary" onClick={() => { setQueue(null); setI(0); setScore({ solved: 0, failed: 0 }) }}>Back to drills</button><Link to="/" className="btn">Home</Link></div>
        </div>
      </div>
    )
    const vs = g?.source ? `vs ${g.opponent?.name ?? 'opponent'} (${g.opponent?.rating ?? '?'}) on ${g.source}` : g ? `vs Stockfish level ${g.level}` : ''
    return (
      <div className="mx-auto flex h-[calc(100dvh-var(--topbar)-56px)] w-full max-w-3xl flex-col px-4 py-4 md:h-[calc(100dvh-var(--topbar))]">
        <div className="mb-2 flex items-center justify-between text-[12px]"><span className="label">Drill {i + 1}/{queue.length} · {score.solved} found</span><button className="label hover:text-ink" onClick={() => setQueue(null)}>× stop</button></div>
        <Drill key={d.drillId} drill={d} context={`${g ? new Date(g.endedAt ?? g.updatedAt).toLocaleDateString() : ''} · ${vs} · move ${Math.floor(d.ply / 2) + 1}`}
          onResult={(ok) => { void recordDrill(d.drillId, ok); setScore((s) => (ok ? { ...s, solved: s.solved + 1 } : { ...s, failed: s.failed + 1 })) }}
          onNext={() => setI(i + 1)} nextLabel={i + 1 < queue.length ? 'Next drill' : 'Finish'} />
      </div>
    )
  }

  const themes = Object.entries(drills.reduce<Record<string, number>>((a, d) => { const k = d.theme ?? 'other'; a[k] = (a[k] ?? 0) + 1; return a }, {})).sort((a, b) => b[1] - a[1])
  const mastered = drills.filter((d) => d.box === 0).length
  return (
    <div className={PAGE}>
      <PageHeader title="DRILLS" sub="Your own game mistakes. Each comes back until you find the better move: after 1, 3, 7, 16 and 35 days." />
      <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
        <div className="panel flex flex-col justify-between p-6">
          <div className="label">Due today</div>
          <div className="my-4"><span className="pixel text-[64px] leading-none">{due.length}</span><span className="ml-3 text-muted">of {drills.length} drills · {mastered} mastered</span></div>
          <button className="btn btn-primary justify-center py-3" disabled={!due.length} onClick={() => setQueue(due.slice(0, 15).map((d) => d.drillId))}>{due.length ? `Start (${Math.min(15, due.length)})` : 'Nothing due today'}</button>
        </div>
        <AnalyseAll pending={pending} />
      </div>
      {drills.length > 0 && (
        <>
          <div className="mt-8"><SectionLabel n="02">What you keep getting wrong</SectionLabel></div>
          <div className="flex flex-wrap gap-2 text-[12px]">{themes.map(([t, n]) => <span key={t} className="border border-line px-2 py-1">{t in THEMES ? THEMES[t as ThemeId].name : 'no clear theme'} · {n}</span>)}</div>
          <div className="mt-8"><SectionLabel n="03">Ladder</SectionLabel></div>
          <div className="flex flex-wrap gap-1">
            {[...drills].sort((a, b) => a.box - b.box).map((d) => <span key={d.drillId} title={`${d.box ? `step ${d.box}/${INTERVALS.length}, due ${d.due}` : 'mastered'}`}
              className={`h-3 w-3 border ${d.box === 0 ? 'border-accent bg-accent' : isDrillDue(d, app.today) ? 'border-bad' : 'border-line-strong'}`} />)}
          </div>
        </>
      )}
    </div>
  )
}

/** Analyse every finished game in turn (stays on this page; about 20 s per game). */
function AnalyseAll({ pending }: { pending: GameRecord[] }) {
  const [running, setRunning] = useState(false)
  const [done, setDone] = useState(0)
  const next = running ? pending[0] : undefined
  useEffect(() => {
    if (!next) { if (running && !pending.length) setRunning(false); return }
    const abort = new AbortController()
    analyseGame(next, abort.signal).then((r) => { if (r) setDone((n) => n + 1) }, () => setRunning(false)) // no engine: stop, never loop
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next?.gameId, running])
  return (
    <div className="panel p-6">
      <div className="label mb-3">Find your mistakes</div>
      {pending.length ? (
        <>
          <p className="text-[12px] text-muted">{pending.length} game{pending.length > 1 ? 's' : ''} not analysed yet. Stockfish runs in this tab, about 20 s per game; keep the page open.</p>
          <button className="btn mt-4" onClick={() => setRunning(!running)}>{running ? `Pause (${done} done)` : `Analyse ${pending.length} game${pending.length > 1 ? 's' : ''}`}</button>
          {running && <p className="mt-2 text-[11px] text-info">[i] analysing… new mistakes become drills as they are found.</p>}
        </>
      ) : <p className="text-[12px] text-muted">All your games are analysed. Import more from chess.com on <Link to="/play" className="underline">Play</Link>.</p>}
    </div>
  )
}
