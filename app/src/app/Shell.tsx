import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useApp } from './data'
import { updateProfile, useLive } from '../core/store'
import { FeedbackButton } from '../components/Feedback'
import Coach, { CoachButton } from '../components/Coach'
import { useCoachDocked } from '../lib/coachUi'
import { listDrills } from '../core/store'
import { isDrillDue } from '@shared/drills'

const NAV = [
  { to: '/play', label: 'Play' },
  { to: '/learn', label: 'Learn' },
  { to: '/rush', label: 'Rush' },
  { to: '/review', label: 'Review' },
  { to: '/stats', label: 'Stats' },
] as const

export default function Shell() {
  const app = useApp()
  const path = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => { document.documentElement.dataset.theme = app.profile.theme }, [app.profile.theme])
  const active = (to: string) => path === to || path.startsWith(to + '/') || (to === '/learn' && path === '/session') || (to === '/review' && path === '/drills')
  const drillsDue = useLive(async () => (await listDrills()).filter((d) => isDrillDue(d, app.today)).length, [app.today], 0)
  const reviewCount = app.due.length + drillsDue
  const docked = useCoachDocked()

  const navItems = NAV.map((n) => (
    <Link key={n.to} to={n.to} className={`flex h-full items-center whitespace-nowrap border-b-2 px-2.5 text-[12px] uppercase tracking-[.1em] ${active(n.to) ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
      {n.label}
      {n.to === '/review' && reviewCount > 0 && <span className="pixel ml-1.5 bg-accent/15 px-1 text-[11px] text-accent" aria-label={`${reviewCount} due`}>{reviewCount}</span>}
    </Link>
  ))

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 flex h-[var(--topbar)] shrink-0 items-center gap-4 border-b border-line bg-bg px-4">
        <Link to="/" className="flex items-center gap-2 whitespace-nowrap text-[13px] font-semibold uppercase tracking-[.14em]">
          <span className="pixel text-[18px] text-accent">♞</span><span className="hidden sm:inline">Open Chess Trainer</span>
        </Link>
        <nav className="hidden h-full md:flex" aria-label="Main">{navItems}</nav>
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <Link to="/stats" className="whitespace-nowrap text-[12px] text-muted hover:text-ink" title={`Today ${app.todayCount}/${app.profile.dailyGoal} puzzles · ${app.streak}-day streak · ${app.level.into}/${app.level.span} XP to level ${app.level.level + 1}`}>
            <span className="hidden lg:inline"><span className={app.todayCount >= app.profile.dailyGoal ? 'text-good' : 'text-ink'}>{app.todayCount}/{app.profile.dailyGoal}</span> today · </span>
            <span className="text-ink">{app.streak}d</span> · <span className="pixel text-ink">LV{app.level.level}</span>
            <div className="mt-0.5 h-[2px] bg-line"><div className="h-full bg-accent" style={{ width: `${Math.round(app.level.progress * 100)}%` }} /></div>
          </Link>
          <CoachButton />
          <FeedbackButton />
          <AccountBadge />
          <button className="btn btn-ghost !px-1.5 !py-1" aria-label="Toggle light/dark theme"
            onClick={() => updateProfile({ theme: app.profile.theme === 'dark' ? 'light' : 'dark' })}>{app.profile.theme === 'dark' ? '◐' : '◑'}</button>
        </div>
      </header>
      <AchievementToast />
      <Coach />
      <main className={`flex min-h-0 flex-1 flex-col pb-[56px] md:pb-0 ${docked ? 'xl:mr-[400px]' : ''}`}><Outlet /></main>
      <nav className="fixed inset-x-0 bottom-0 z-20 flex h-[56px] items-stretch justify-around border-t border-line bg-bg md:hidden" aria-label="Main mobile">{navItems}</nav>
    </div>
  )
}

function AccountBadge() {
  const app = useApp()
  const dot = app.sync === 'idle' ? 'bg-good' : app.sync === 'flushing' ? 'bg-accent' : app.sync === 'paused' ? 'bg-line-strong' : 'bg-bad'
  const syncTitle = app.sync === 'idle' ? 'Synced' : app.sync === 'flushing' ? 'Syncing…' : app.sync === 'offline' ? `Offline — ${app.pending} change(s) will sync later` : app.sync === 'error' ? 'Sync error, retrying' : 'Not syncing'
  if (app.auth === 'signedOut' || app.auth === 'redirecting') return <button className="btn !py-1 text-[11px]" onClick={app.signIn}>Sign in</button>
  if (app.auth === 'noServer') return <span className="label hidden sm:inline" title="No server: guest mode, progress stays on this device">guest</span>
  if (app.auth === 'checking') return null
  const name = app.auth === 'local' ? 'local' : app.me?.user?.name?.split(' ')[0] ?? 'me'
  return (
    <span className="flex items-center gap-2 text-[11px] uppercase tracking-[.1em]" title={syncTitle}>
      <span className={`h-1.5 w-1.5 ${dot}`} aria-label={syncTitle} />
      <span className="hidden xl:inline">{name}</span>
      {app.auth === 'signedIn' && <button className="text-faint hover:text-ink" onClick={app.signOut} aria-label="Sign out">⏻</button>}
    </span>
  )
}

/** Log-line toast when an achievement is newly earned (not on first load). */
function AchievementToast() {
  const app = useApp()
  const seen = useRef<Set<string> | null>(null)
  const [toast, setToast] = useState<{ name: string; desc: string } | null>(null)
  useEffect(() => {
    const earned = new Set(app.achievements.filter((a) => a.earned).map((a) => a.id))
    const newest = app.progress.events.at(-1)
    const justNow = !!newest && Date.now() - Date.parse(newest.finishedAt) < 30_000 // earned by an attempt just finished, not by loading history
    if (seen.current && justNow) {
      const fresh = app.achievements.find((a) => a.earned && !seen.current!.has(a.id))
      if (fresh) { setToast(fresh); setTimeout(() => setToast(null), 4500) }
    }
    seen.current = earned
  }, [app.achievements, app.progress.events.length])
  if (!toast) return null
  return (
    <div className="fixed bottom-[72px] right-4 z-40 border border-accent bg-bg px-4 py-3 font-mono text-[12px] shadow-none md:bottom-6" role="status">
      <span className="pixel text-accent">◆</span> [achievement] <b>{toast.name}</b> <span className="text-muted">· {toast.desc}</span>
    </div>
  )
}
