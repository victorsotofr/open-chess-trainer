/** The coach's facts for this device: your games, their cached analysis, and your puzzle progress. */
import { useMemo } from 'react'
import { useNavigate } from '@tanstack/react-router'
import type { GameRecord } from '@shared/game'
import { useApp } from '../app/data'
import { db, listGames, startRun, useLive, type GameAnalysis } from '../core/store'
import { gameFindings, practiceQueue, recentGames, suggestLevel, weakChapters } from './coach'
import { isUnlocked } from './gamify'
import type { AppData } from '../app/data'
import { isCurrent } from './mistakes'

/** The course's chapters in order (the pack also holds the Rush pool, which is not a chapter). */
const courseChapters = (app: Pick<AppData, 'loaded' | 'byChapter'>) => (app.loaded?.book.chapters ?? []).map((c) => c.chapter).filter((c) => app.byChapter.has(c))

/** The chapters open to practise: the same rule as the Learn map (the previous chapter is complete). */
export function openChapters(app: Pick<AppData, 'loaded' | 'byChapter' | 'chapterDone' | 'profile'>): number[] {
  const chapters = courseChapters(app)
  const done = chapters.map((c) => (app.chapterDone.get(c) ? 1 : 0))
  return chapters.filter((_, i) => isUnlocked(i, done, app.profile.freePlay))
}

export function useCoach() {
  const app = useApp()
  const games = useLive(() => listGames(), [], [] as GameRecord[])
  const analyses = useLive(() => db.analysis.toArray(), [], [] as GameAnalysis[])
  return useMemo(() => {
    const byId = new Map(analyses.map((a) => [a.gameId, a]))
    const recent = recentGames(games)
    const analysed = (g: GameRecord) => isCurrent(byId.get(g.gameId), g)
    const findings = recent.filter(analysed).flatMap((g) => gameFindings(g, byId.get(g.gameId)!.positions))
    const inCourse = new Set(courseChapters({ loaded: app.loaded, byChapter: app.byChapter }))
    const exercises = (app.loaded?.book.exercises ?? []).filter((e) => inCourse.has(e.chapter))
    return { games, findings, pending: recent.filter((g) => !analysed(g)), exercises, openChapters: openChapters({ loaded: app.loaded, byChapter: app.byChapter, chapterDone: app.chapterDone, profile: app.profile }),
      suggested: suggestLevel(games), needs: weakChapters(findings, exercises, app.progress, app.today) }
  }, [games, analyses, app.loaded, app.byChapter, app.chapterDone, app.profile, app.progress, app.today])
}

/** Start a short practice run in a chapter (same XP and review rules as a chapter run). */
export function usePractise() {
  const app = useApp()
  const nav = useNavigate()
  return async (chapter: number) => {
    const exs = app.byChapter.get(chapter)
    if (!exs?.length || !app.loaded) return
    await startRun({ kind: 'chapter', queue: practiceQueue(exs, app.progress, app.today), chapter, contentVersion: app.loaded.contentVersion })
    await nav({ to: '/session' })
  }
}
