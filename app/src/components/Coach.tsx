/**
 * The coach: a bubble that opens a drawer with computed facts (always) and an AI chat (when the
 * server has a key). Hidden while you are solving or playing, so it can never act as a free hint.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import { Link, useRouterState } from '@tanstack/react-router'
import { useApp } from '../app/data'
import { activeGame, db, getMeta, listDrills, setMeta, useLive, type GameAnalysis } from '../core/store'
import { isDrillDue, type DrillRecord } from '@shared/drills'
import { blunderHistory, blunderTrend } from '../lib/insights'
import { reviewFacts } from '../lib/review'
import { isCurrent } from '../lib/mistakes'
import { useAi } from '../lib/useAi'
import { doneCoachRequest, jumpTo, reviewWithCoach, setCoachOpen, useCoachOpen, useCoachRequest, useReviewFocus } from '../lib/coachBus'
import { analyseGame } from '../lib/analysis'
import { linkMoves, parseReply, readAnswer, snapshot, suggestionsFor, withoutPartialToken } from '../lib/coach'
import { useCoach } from '../lib/useCoach'
import Practise from './Practise'

interface Msg { role: 'user' | 'assistant'; content: string; actions?: string[]; reasoning?: string }


/** The coach is unavailable while you solve or play, so it can never act as a free hint. */
function useCoachHidden() {
  const path = useRouterState({ select: (s) => s.location.pathname })
  const playing = useLive(async () => !!(await activeGame()), [], false)
  return path === '/session' || path === '/rush' || path === '/drills' || (path === '/play' && playing)
}

/** Top-bar button (only when the AI coach is available; everything else lives in the pages). Shortcut: C. */
export function CoachButton() {
  const hidden = useCoachHidden()
  const open = useCoachOpen()
  const ai = useAi()
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey || hidden || !ai?.enabled || t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return
      setCoachOpen(!open)
    }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }, [hidden, open, ai?.enabled])
  if (!ai?.enabled) return null
  return (
    <button className={`btn !px-2 !py-1 text-[11px] ${open && !hidden ? 'btn-primary' : ''}`} disabled={hidden} onClick={() => setCoachOpen(!open)} aria-label="Open the coach" aria-pressed={open}
      title={hidden ? 'The coach waits until you finish solving or playing' : 'Coach (C)'}>
      <span className="pixel">♞</span><span className="hidden lg:inline">Coach</span>
    </button>
  )
}

/** True when the panel is on screen: the shell narrows the page beside it on wide screens. */
export function useCoachDocked() {
  const hidden = useCoachHidden()
  const open = useCoachOpen()
  const ai = useAi()
  return open && !hidden && !!ai?.enabled
}

/** The drawer, mounted once in the shell. */
export default function Coach() {
  const hidden = useCoachHidden()
  const open = useCoachOpen()
  useEffect(() => { if (hidden) setCoachOpen(false) }, [hidden])
  const request = useCoachRequest()
  useEffect(() => { if (request && !hidden) setCoachOpen(true) }, [request, hidden])
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') setCoachOpen(false) }
    addEventListener('keydown', h); return () => removeEventListener('keydown', h)
  }, [open])
  const ai = useAi()
  if (hidden || !open || !ai?.enabled) return null
  return <Drawer onClose={() => { doneCoachRequest(); setCoachOpen(false) }} />
}

/** Analyse recent games one at a time while the drawer is open. */
function useAnalysePending(pending: ReturnType<typeof useCoach>['pending']) {
  const next = pending[0]
  useEffect(() => {
    if (!next) return
    const abort = new AbortController()
    void analyseGame(next, abort.signal)
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next?.gameId, next?.moves.length])
}

function Drawer({ onClose }: { onClose: () => void }) {
  const app = useApp()
  const coach = useCoach()
  // the game on screen, if any: the review page analyses it itself, so don't do it twice
  const gameId = useRouterState({ select: (s) => /^\/play\/(.+)$/.exec(s.location.pathname)?.[1] ?? null })
  const game = coach.games.find((g) => g.gameId === gameId)
  const analysis = useLive(async () => (gameId ? (await db.analysis.get(gameId)) ?? null : null), [gameId], null)
  const ready = !!game && analysis?.gameId === game.gameId && isCurrent(analysis, game)
  const pending = coach.pending.filter((g) => g.gameId !== gameId)
  useAnalysePending(pending)
  const wanted = useCoachRequest()
  const drills = useLive(() => listDrills(), [], [] as DrillRecord[])
  const analyses = useLive(() => db.analysis.toArray(), [], [] as GameAnalysis[])
  const [focus, setFocus] = useState<{ gameId: string; ply: number } | null>(null)
  const status = useAi()
  const [chat, setChat] = useState<Msg[] | null>(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<{ text: string; reasoning: string; actions: string[] } | null>(null)
  const [seconds, setSeconds] = useState(0)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), []) // closing the drawer stops the answer
  useEffect(() => {
    if (!busy) return
    setSeconds(0)
    const t = setInterval(() => setSeconds((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [busy])
  const [error, setError] = useState('')
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => { void getMeta<Msg[]>('coachChat', []).then(setChat) }, [])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat?.length, busy, live?.text, live?.reasoning])

  // a question sent from a page: ask it once, when the game is analysed and the coach is ready
  useEffect(() => {
    if (!wanted || !status || !chat || busy) return
    if (!status.enabled) { doneCoachRequest(); return }
    if (wanted.gameId !== gameId || !ready) return
    doneCoachRequest()
    setFocus(wanted.ply === null ? null : { gameId: wanted.gameId, ply: wanted.ply })
    void ask(wanted.question, wanted.ply)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, status, chat === null, busy, gameId, ready])

  async function ask(text: string, ply: number | null = focus && focus.gameId === gameId ? focus.ply : null) {
    const q = text.trim()
    if (!q || busy || !chat) return
    const facts = snapshot({ games: coach.games, findings: coach.findings, exercises: coach.exercises, progress: app.progress, today: app.today,
      streak: app.streak, dailyGoal: app.profile.dailyGoal, openChapters: coach.openChapters })
    const finished = coach.games.filter((g) => (g.status === 'finished' || g.status === 'abandoned') && g.moves.length >= 8)
    const analysedIds = new Set(analyses.filter((a) => { const g = finished.find((x) => x.gameId === a.gameId); return g && isCurrent(a, g) }).map((a) => a.gameId))
    const extra = { drills: { dueToday: drills.filter((d) => isDrillDue(d, app.today)).length, total: drills.length, mastered: drills.filter((d) => d.box === 0).length,
      gamesNotYetAnalysed: finished.filter((g) => !analysedIds.has(g.gameId)).length }, blundersPerGame: blunderTrend(blunderHistory(coach.games, analyses)) }
    const sentFacts = ready ? { ...facts, ...extra, gameOnScreen: reviewFacts(game, analysis.positions, ply) } : { ...facts, ...extra }
    const history = [...chat, { role: 'user' as const, content: q }]
    setChat(history); setInput(''); setError(''); setBusy(true); setLive(null)
    const abort = new AbortController()
    request.current = abort
    try {
      let sent = history.slice(-11).map(({ role, content }) => ({ role, content: content.slice(0, 8000) }))
      while (sent[0].role !== 'user') sent = sent.slice(1)
      const r = await fetch('/api/coach', { method: 'POST', credentials: 'include', signal: abort.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ snapshot: sentFacts, messages: sent }) })
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`)
      const reply = await readAnswer(r.body, (soFar) => setLive({ ...soFar, actions: facts.actions }))
      const done: Msg[] = [...history, { role: 'assistant', content: reply.text, actions: facts.actions, reasoning: reply.reasoning.slice(0, 12_000) }]
      setChat(done); await setMeta('coachChat', done.slice(-30))
    } catch (e) {
      setChat(chat); setInput(q); setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false); setLive(null) }
  }

  const path = useRouterState({ select: (s) => s.location.pathname })
  const page = game ? 'game' : path.startsWith('/stats') ? 'stats' : path.startsWith('/play') ? 'play' : path.startsWith('/learn') ? 'learn' : path === '/review' || path === '/drills' ? 'review' : 'home'
  const reviewFocus = useReviewFocus()
  const focusLabel = reviewFocus && reviewFocus.gameId === gameId ? reviewFocus.label : null
  const asked = new Set((chat ?? []).filter((m) => m.role === 'user').map((m) => m.content))
  const suggestions = suggestionsFor(page, { game: !!game, focus: focusLabel, drillsDue: drills.filter((d) => isDrillDue(d, app.today)).length }).filter((q) => !asked.has(q))
  const sans = useMemo(() => { if (!game) return []; const g = new Chess(game.initialFen); return game.moves.map((u) => g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san) }, [game])
  const moves = game ? { sans, initialFen: game.initialFen, onJump: (ply: number) => jumpTo(game.gameId, ply) } : undefined
  const context = game ? `this game · vs ${game.source ? game.opponent?.name ?? 'opponent' : `Stockfish L${game.level}`} · ${new Date(game.endedAt ?? game.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
    : ({ home: 'your plan', stats: 'your progress', play: 'playing', learn: 'the course', review: 'your mistakes' } as Record<string, string>)[page]
  function suggest(q: string) {
    if (page === 'game' && game && /^Review this game/.test(q)) return reviewWithCoach(game.gameId)
    if (focusLabel && reviewFocus && q.startsWith(`Why was ${focusLabel}`)) { setFocus({ gameId: reviewFocus.gameId, ply: reviewFocus.ply }); return void ask(q, reviewFocus.ply) }
    void ask(q)
  }
  const waiting = page === 'game' && !ready

  return (
    <aside className="fixed bottom-[56px] right-0 top-[var(--topbar)] z-30 flex w-full flex-col border-l border-line bg-bg md:bottom-0 lg:w-[400px]" aria-label="Coach">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2">
        <span className="min-w-0 truncate text-[12px]"><span className="label !text-ink">♞ Coach</span> <span className="text-muted">· {context}</span></span>
        <span className="flex shrink-0 items-center gap-2">
          {!!chat?.length && <button className="label hover:text-ink" onClick={() => { setChat([]); void setMeta('coachChat', []) }}>new chat</button>}
          <button className="btn btn-ghost !px-2 !py-1" onClick={onClose} aria-label="Close the coach" title="Close (C)">×</button>
        </span>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {chat?.length === 0 && !busy && (
          <div className="text-[13px] text-muted">
            <p>Ask about {page === 'game' ? 'this game' : 'anything in your training'}: I see your games, your drills and your puzzle progress.</p>
            <div className="mt-3 flex flex-col items-start gap-2">
              {suggestions.map((q) => <button key={q} className="border border-line px-3 py-2 text-left text-[12px] text-ink hover:border-accent disabled:opacity-50" disabled={waiting && page === 'game'} onClick={() => suggest(q)}>{q}</button>)}
            </div>
            {waiting && <p className="mt-2 text-[11px] text-info">[i] Stockfish is still analysing this game.</p>}
          </div>
        )}
        {chat?.map((m, i) => m.role === 'user'
          ? <div key={i} className="ml-8 border-l-2 border-accent pl-3 text-[12px]">{m.content}</div>
          : <div key={i} className="space-y-2">
              {m.reasoning && <details className="text-[11px] text-faint"><summary className="label cursor-pointer !text-faint hover:!text-ink">reasoning</summary><div className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap border-l border-line-strong pl-3">{m.reasoning}</div></details>}
              <Answer text={m.content} actions={m.actions ?? []} onGo={onClose} moves={moves} />
            </div>)}
        {live?.reasoning && !live.text && <Reasoning text={live.reasoning} />}
        {live?.text && <Answer text={withoutPartialToken(live.text)} actions={live.actions} onGo={onClose} moves={moves} />}
        {busy && (
          <div className="label flex items-center gap-2" role="status">
            <span className="h-2 w-2 animate-pulse bg-accent" />
            {live?.text ? 'writing' : live?.reasoning ? 'thinking' : 'sending'}… <span className="pixel" aria-hidden>{seconds}s</span>
          </div>
        )}
        {error && <div className="text-[12px] text-bad" role="alert">[x] {error}</div>}
        <div ref={end} />
      </div>
      <div className="border-t border-line p-3">
        {!!chat?.length && !busy && (
          <div className="-mx-3 mb-2 flex gap-2 overflow-x-auto px-3 pb-1">
            {suggestions.slice(0, 2).map((q) => <button key={q} className="shrink-0 border border-line px-2 py-1 text-[11px] text-muted hover:border-accent hover:text-ink disabled:opacity-50" disabled={waiting} onClick={() => suggest(q)}>{q.length > 48 ? `${q.slice(0, 46)}…` : q}</button>)}
          </div>
        )}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(input) }}>
          <input className="min-w-0 flex-1 border border-line-strong bg-bg px-2 py-1.5 text-[13px]" value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} placeholder={page === 'game' ? 'ask about this game…' : 'ask your coach…'} aria-label="Ask your coach" />
          <button className="btn btn-primary" disabled={busy || !input.trim()}>Ask</button>
        </form>
        <p className="mt-1.5 text-[10px] text-faint">{coach.pending.length > 0 ? `Analysing your games (${coach.pending.length} left) · ` : ''}Sends your stats, game moves and this chat to {status?.provider} ({status?.model}). AI can be wrong.</p>
      </div>
    </aside>
  )
}

function Answer({ text, actions, onGo, moves }: { text: string; actions: string[]; onGo: () => void; moves?: { sans: string[]; initialFen: string; onJump: (ply: number) => void } }) {
  const prose = (t: string, k: number) => !moves ? <span key={k}>{t}</span> : <span key={k}>{linkMoves(t, moves.sans, moves.initialFen).map((p, j) => 'text' in p ? p.text
    : <button key={j} className="font-mono text-[12px] text-accent underline decoration-dotted underline-offset-2 hover:text-ink" onClick={() => moves.onJump(p.ply)} title="Show on the board">{p.move}</button>)}</span>
  return (
    <div className="whitespace-pre-wrap font-sans text-[13px] leading-relaxed">
      {parseReply(text, actions).map((p, k) => 'text' in p ? prose(p.text, k)
        : p.action === 'drills' ? <Link key={k} to="/drills" onClick={onGo} className="btn !px-2 !py-1 !text-[11px] font-mono">▸ drills</Link>
        : p.action === 'practise' ? <Practise key={k} chapter={p.n} onGo={onGo} />
        : <Link key={k} to="/play" search={{ level: p.n }} onClick={onGo} className="btn !px-2 !py-1 !text-[11px] font-mono">▸ play level {p.n}</Link>)}
    </div>
  )
}

/** The model's draft as it comes in: the last few lines, newest at the bottom. */
function Reasoning({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [text])
  return (
    <div className="border-l border-line-strong pl-3">
      <div className="label mb-1 !text-faint">reasoning · a draft, not the answer</div>
      <div ref={box} className="max-h-40 overflow-hidden whitespace-pre-wrap text-[11px] leading-relaxed text-muted" aria-live="off">{text}</div>
    </div>
  )
}
