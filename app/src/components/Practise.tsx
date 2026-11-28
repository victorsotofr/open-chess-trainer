import { useApp } from '../app/data'
import { CHAPTER_THEMES } from '../lib/coach'
import { openChapters, usePractise } from '../lib/useCoach'

/** "Practise ch. N" button; says so plainly when the chapter is still locked or the book is not loaded. */
export default function Practise({ chapter, className = 'btn !px-2 !py-1 !text-[11px]', onGo }: { chapter: number; className?: string; onGo?: () => void }) {
  const app = useApp()
  const practise = usePractise()
  if (!app.loaded?.book.chapters.some((c) => c.chapter === chapter) || !app.byChapter.has(chapter)) return null
  const label = `ch.${chapter} · ${CHAPTER_THEMES[chapter]}`
  if (!openChapters(app).includes(chapter))
    return <span className="label" title="Complete the previous chapter, or turn on Free play in Stats">{label} · locked</span>
  return <button className={className} onClick={() => { onGo?.(); void practise(chapter) }}>▸ practise {label}</button>
}
