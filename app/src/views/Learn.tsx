import { Link } from '@tanstack/react-router'
import { useApp } from '../app/data'
import { BookGate, Credit, PAGE, PageHeader, SectionLabel, Squares, Stars } from '../components/common'
import { completion, isUnlocked } from '../lib/gamify'

export default function Learn() {
  return <BookGate><LearnMap /></BookGate>
}

function LearnMap() {
  const app = useApp()
  const chapters = app.loaded!.book.chapters.filter((c) => app.byChapter.has(c.chapter))
  const starList = chapters.map((c) => app.chapterStars.get(c.chapter) ?? 0)
  const parts = [...new Set(chapters.map((c) => c.part))]
  return (
    <div className={PAGE}>
      <PageHeader title="LEARN" sub={<Credit />} right={app.profile.freePlay && <span className="label border border-line-strong px-2 py-1">free play on</span>} />
      {(() => {
        const doneList = chapters.map((c) => (app.chapterDone.get(c.chapter) ? 1 : 0))
        const i = chapters.findIndex((_c, k) => isUnlocked(k, doneList, app.profile.freePlay) && !doneList[k])
        const next = i >= 0 ? chapters[i] : null
        if (!next) return null
        const exs = app.byChapter.get(next.chapter)!
        const solved = exs.filter((e) => app.progress.puzzles.get(e.id)).length
        return (
          <Link to="/learn/$chapter" params={{ chapter: String(next.chapter) }} className="panel mb-8 flex flex-wrap items-center justify-between gap-3 border-accent p-4 hover:border-ink">
            <div><div className="label">Next lesson</div><div className="mt-1 text-[15px] font-semibold">{String(next.chapter).padStart(2, '0')} · {next.name}</div><div className="text-[11px] text-muted">{(() => { const k = completion(exs, app.progress, next.completeAfter ?? 12); return `${k.fresh}/${k.need} fresh solves to complete it and unlock the next chapter` })()}</div></div>
            <span className="btn btn-primary">{solved ? 'Continue' : 'Start'} →</span>
          </Link>
        )
      })()}
      {parts.map((part, pi) => (
        <section key={part} className="mb-8">
          <SectionLabel n={String(pi + 1).padStart(2, '0')}>{part}</SectionLabel>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {chapters.filter((c) => c.part === part).map((c) => {
              const i = chapters.indexOf(c)
              const open = isUnlocked(i, chapters.map((x) => (app.chapterDone.get(x.chapter) ? 1 : 0)), app.profile.freePlay)
              const exs = app.byChapter.get(c.chapter)!
              const items = exs.map((e) => { const p = app.progress.puzzles.get(e.id); return !p ? 'empty' as const : p.firstTry ? 'clean' as const : 'done' as const })
              const solved = items.filter((x) => x !== 'empty').length
              const body = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <span className="pixel text-[28px] leading-none text-faint">{String(c.chapter).padStart(2, '0')}</span>
                    {open ? <Stars n={starList[i]} /> : <span className="label">locked</span>}
                  </div>
                  <div className="mt-3 text-[14px] font-semibold">{c.name}</div>
                  <div className="mt-1 text-[11px] text-muted">{solved}/{exs.length} solved{(() => { const k = completion(exs, app.progress, c.completeAfter ?? 12); return k.done ? ' · complete' : ` · ${k.fresh}/${k.need} to complete` })()}</div>
                  <div className="mt-3"><Squares items={items} size={7} /></div>
                </>
              )
              return open
                ? <Link key={c.chapter} to="/learn/$chapter" params={{ chapter: String(c.chapter) }} className="panel block p-4 hover:border-ink">{body}</Link>
                : <div key={c.chapter} className="panel block p-4 opacity-45" title="Earn ★ in the previous chapter to unlock">{body}</div>
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
