import { Link, useNavigate } from '@tanstack/react-router'
import { useApp } from '../app/data'
import { Credit, SectionLabel } from '../components/common'
import { startRun } from '../core/store'
import { rushBest } from '../machines/rush'
import { adoptSession, otherDeviceSessions, type RemoteSession } from '../core/sync'
import { useEffect, useState, type ReactNode } from 'react'
import { listDrills, useLive } from '../core/store'
import { isDrillDue, type DrillRecord } from '@shared/drills'
import { dayIn } from '@shared/progress'
import { useCoach } from '../lib/useCoach'
import Practise from '../components/Practise'
import { LEVELS } from '../machines/vsComputer'

export default function Home() {
  const app = useApp()
  const nav = useNavigate()
  const s = app.session
  const resume = s && s.index < s.queue.length && app.loaded ? s : null
  const resumeEx = resume ? app.loaded!.byId.get(resume.queue[resume.index]) : null
  const ch = resumeEx ? app.loaded!.book.chapters.find((c) => c.chapter === resumeEx.chapter) : null

  // another device's last *synced* checkpoint, newer than this device's session → let the user choose
  const [remote, setRemote] = useState<RemoteSession | null>(null)
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    if (app.auth !== 'local' && app.auth !== 'signedIn') return
    let alive = true
    otherDeviceSessions().then((list) => {
      const newest = list[0]
      if (alive && newest && (!s || newest.updatedAt > s.updatedAt) && newest.record.runId !== s?.runId) setRemote(newest)
    }).catch(() => {})
    return () => { alive = false }
  }, [app.auth, app.sync, s])
  const remoteEx = remote && app.loaded ? app.loaded.byId.get(remote.record.queue[remote.record.index]) : null

  async function startReview() {
    if (!app.loaded || !app.due.length) return
    await startRun({ kind: 'review', queue: app.due.map((e) => e.id), chapter: null, contentVersion: app.loaded.contentVersion })
    nav({ to: '/session' })
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 md:py-10">
      <SectionLabel n="01">Choose</SectionLabel>
      <div className="grid gap-4 md:grid-cols-2">
        <Link to="/play" className="group panel relative flex min-h-[200px] flex-col justify-between p-6 hover:border-ink">
          <div className="label">Mode A · no account needed</div>
          <div>
            <div className="pixel text-[44px] leading-none">PLAY</div>
            <div className="mt-2 text-muted">Play a game against the computer. Pick a level, take your time.</div>
          </div>
          <div className="text-[12px] uppercase tracking-[.1em] group-hover:text-accent">&gt; start a game</div>
        </Link>
        <Link to="/learn" className="group panel relative flex min-h-[200px] flex-col justify-between border-accent/60 p-6 hover:border-accent">
          <div className="label">Mode B · lessons, progress, review</div>
          <div>
            <div className="pixel text-[44px] leading-none">LEARN</div>
            <div className="mt-2 text-muted">A guided tactics course: learn an idea, see it, practise it, then spot it on your own.</div>
          </div>
          <div className="flex items-end justify-between gap-4">
            <span className="text-[12px] uppercase tracking-[.1em] group-hover:text-accent">&gt; start the course</span>
          </div>
        </Link>
      </div>
      <div className="mt-3"><Credit /></div>

      {remote && remoteEx && !dismissed && (
        <div className="mt-6 panel flex flex-wrap items-center justify-between gap-3 border-accent p-4" role="alert">
          <div className="text-[13px]">Resume your <b>{remote.device ?? 'other device'}</b> session: puzzle #{remoteEx.id} ({remote.record.index + 1}/{remote.record.queue.length}{remote.record.puzzle?.moves.length ? `, move ${remote.record.puzzle.moves.length + 1}` : ''}) — or continue this device's.</div>
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={async () => { await adoptSession(remote); nav({ to: '/session' }) }}>Resume {remote.device ?? 'other'} session</button>
            <button className="btn" onClick={() => setDismissed(true)}>Continue here</button>
          </div>
        </div>
      )}
      <NextUp />
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="panel p-5">
          <div className="label mb-3">Continue</div>
          {resume && resumeEx ? (
            <>
              <div className="text-[15px]">{resume.runKind === 'review' ? 'Review session' : `Ch. ${ch?.chapter} · ${ch?.name}`}</div>
              <div className="mt-1 text-muted text-[12px]">Puzzle #{resumeEx.id} · {resume.index + 1}/{resume.queue.length}{resume.puzzle && !resume.puzzle.saved && resume.puzzle.moves.length ? ` · move ${resume.puzzle.moves.length + 1}` : ''}</div>
              <Link to="/session" className="btn btn-primary mt-4">Resume</Link>
            </>
          ) : <div className="text-muted text-[13px]">No session in progress. Pick a chapter in <Link to="/learn" className="underline">Learn</Link>.</div>}
        </div>
        <div className="panel p-5">
          <div className="label mb-3">Fix my mistakes · or rush</div>
          <div className="pixel text-[34px] leading-none">{app.due.length}</div>
          <div className="mt-1 text-muted text-[12px]">{app.due.length ? 'puzzles to fix today' : 'nothing due today'}</div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn" disabled={!app.due.length} onClick={startReview}>Start review</button>
            <Link to="/rush" className="btn">Puzzle rush · best {rushBest(app.progress).best}</Link>
          </div>
        </div>
        <div className="panel p-5">
          <div className="label mb-3">Today's quests</div>
          <ul className="space-y-3">
            {app.quests.map((q) => (
              <li key={q.id}>
                <div className="flex justify-between gap-2 text-[12px]"><span className={q.done ? 'line-through text-muted' : ''}>{q.label}</span><span className="pixel">{q.progress}/{q.target}</span></div>
                <div className="mt-1 h-[3px] bg-line"><div className={`h-full ${q.done ? 'bg-good' : 'bg-accent'}`} style={{ width: `${(q.progress / q.target) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
          <div className="mt-3 text-[11px] text-faint">+15 XP each · +25 for all three</div>
        </div>
      </div>
    </div>
  )
}

/** Today's plan, about 30 minutes: fix your game mistakes, review puzzles, one chapter, one slow game. Ticks itself off. */
function NextUp() {
  const app = useApp()
  const { needs, suggested, pending, games } = useCoach()
  const drills = useLive(() => listDrills(), [], [] as DrillRecord[])
  const drillsDue = drills.filter((d) => isDrillDue(d, app.today)).length
  const drilledToday = drills.filter((d) => d.lastAttemptAt && dayIn(d.lastAttemptAt, app.profile.timeZone) === app.today).length
  const playedToday = games.some((g) => g.status !== 'active' && g.endedAt && dayIn(g.endedAt, app.profile.timeZone) === app.today)
  const top = needs[0]
  const steps: { label: string; detail: string; done: boolean; action: ReactNode }[] = [
    { label: 'Fix your game mistakes', detail: drills.length ? `${drillsDue} due${drilledToday ? ` · ${drilledToday} done today` : ''}` : `no drills yet${pending.length ? ` · ${pending.length} games to analyse` : ''}`,
      done: drills.length > 0 && drillsDue === 0, action: <Link to="/drills" className="btn !px-2 !py-1 !text-[11px]">▸ drills</Link> },
    { label: 'Review missed puzzles', detail: `${app.due.length} due`, done: app.due.length === 0, action: <Link to="/review" className="btn !px-2 !py-1 !text-[11px]">▸ review</Link> },
    { label: top ? 'Practise your weakest theme' : 'Continue the course', detail: `${app.todayCount}/${app.profile.dailyGoal} puzzles today`, done: app.todayCount >= app.profile.dailyGoal,
      action: top ? <Practise chapter={top.chapter} /> : <Link to="/learn" className="btn !px-2 !py-1 !text-[11px]">▸ learn</Link> },
    { label: 'Play one slow game, then review it', detail: `10 min or longer · ${suggested.reason}`, done: playedToday,
      action: <Link to="/play" search={{ level: suggested.level }} className="btn !px-2 !py-1 !text-[11px]">▸ play level {suggested.level} · {LEVELS[suggested.level - 1].label}</Link> },
  ]
  const done = steps.filter((s) => s.done).length
  return (
    <div className="panel mt-6 p-5">
      <div className="mb-3 flex items-baseline justify-between"><span className="label">Today's plan · about 30 min</span><span className="pixel text-[14px]">{done}/{steps.length}</span></div>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.label} className="grid grid-cols-[1.5em_1fr] items-start gap-x-2 text-[13px] sm:grid-cols-[1.5em_1fr_auto]">
            <span className={`pixel ${s.done ? 'text-good' : 'text-faint'}`}>{s.done ? '✓' : i + 1}</span>
            <div className={s.done ? 'text-muted line-through' : ''}>{s.label}<div className="text-[11px] text-muted no-underline">{s.detail}</div></div>
            <div className="col-start-2 mt-1 sm:col-start-3 sm:mt-0">{s.action}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}
