/**
 * Coach facts, computed in code from your games and puzzle history: which level to play, which
 * chapters to practise, and the compact snapshot the AI is allowed to see. The AI explains these
 * facts; it never produces them.
 */
import { Chess } from 'chess.js'
import type { GameRecord } from '@shared/game'
import { isDue, type Progress, type PuzzleId } from '@shared/progress'
import { playRating, rated, recordByLevel } from '@shared/rating'
import { LEVELS, START_FEN } from '../machines/vsComputer'
import { explainMistake } from './explain'
import { findMistakes, type PositionEval } from './mistakes'
import { motifOf, THEMES, type Motif } from './motifs'
import { chesscomStats, isBot, speedOf } from './importPgn'

/** The course's chapters (pipeline/curriculum.yaml). */
export const CHAPTER_THEMES: Record<number, string> = {
  1: 'free pieces', 2: 'mate in one', 3: 'forks', 4: 'pins', 5: 'skewers', 6: 'discovered attacks', 7: 'mate in two',
}

export const levelElo = (n: number) => LEVELS.find((l) => l.n === n)?.mid ?? 950
const when = (g: GameRecord) => g.endedAt ?? g.updatedAt

/** Finished games worth learning from, newest first. */
export const recentGames = (games: GameRecord[], n = 10) =>
  games.filter((g) => (g.status === 'finished' || g.status === 'abandoned') && g.moves.length >= 2).sort((a, b) => when(b).localeCompare(when(a))).slice(0, n)

export function suggestLevel(games: GameRecord[]): { level: number; reason: string } {
  const list = games.filter((g) => rated(g, START_FEN)).sort((a, b) => when(b).localeCompare(when(a)))
  if (!list.length) return { level: 2, reason: 'no finished game yet: start low and adjust' }
  const level = list[0].level
  const rec = recordByLevel(games, START_FEN).get(level)!
  const record = `${rec.w}W ${rec.d}D ${rec.l}L at level ${level}`
  const lastThree = list.filter((g) => g.level === level).slice(0, 3)
  if (level > 1 && lastThree.length === 3 && lastThree.every((g) => g.result!.winner !== null && g.result!.winner !== g.color))
    return { level: level - 1, reason: `last 3 games at level ${level} lost: step down and rebuild` }
  if (level < 8 && rec.w >= 2 && rec.w > rec.l && list[0].result!.winner === list[0].color) return { level: level + 1, reason: `${record}: ready for the next one` }
  return { level, reason: `${record}: keep going until you win more than you lose` }
}

export interface Finding { gameId: string; at: string; level: number; move: string; san: string; best: string | null; lost: number; why: string; motif: Motif | null }

const san = (fen: string, uci: string) => new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san

export function gameFindings(game: GameRecord, positions: (PositionEval | null)[]): Finding[] {
  return findMistakes(game, positions).map((m) => ({
    gameId: game.gameId, at: when(game), level: game.level,
    move: `${m.facts.fenBefore.split(' ')[5]}${m.facts.fenBefore.split(' ')[1] === 'w' ? '.' : '...'}`,
    san: san(m.facts.fenBefore, m.facts.played), best: m.facts.best ? san(m.facts.fenBefore, m.facts.best) : null,
    lost: Math.round(m.drop / 10) / 10, why: explainMistake(m.facts), motif: motifOf(m.facts),
  }))
}

export interface ChapterNeed { chapter: number; name: string; inGames: number; gamesWithIt: number; due: number; tried: number; total: number; firstTry: number | null; score: number }
type Ex = { id: PuzzleId; chapter: number; section?: string; boss?: boolean }

/** Chapters that need work, most urgent first: mistakes in your games, then due reviews, then weak first-try accuracy. */
export function weakChapters(findings: Finding[], exercises: Ex[], progress: Progress, today: string): ChapterNeed[] {
  const chapters = [...new Set(exercises.map((e) => e.chapter))]
  return chapters.map((chapter) => {
    const list = exercises.filter((e) => e.chapter === chapter)
    const done = list.map((e) => progress.puzzles.get(e.id)).filter((p) => !!p)
    const hits = findings.filter((f) => f.motif && THEMES[f.motif.theme].chapter === chapter)
    const inGames = hits.length
    const due = done.filter((p) => isDue(p, today)).length
    const firstTry = done.length ? done.filter((p) => p.firstTry).length / done.length : null
    const weak = firstTry !== null && done.length >= 5 ? Math.max(0, 0.8 - firstTry) * 10 : 0
    return { chapter, name: CHAPTER_THEMES[chapter] ?? `chapter ${chapter}`, inGames, gamesWithIt: new Set(hits.map((f) => f.gameId)).size, due, tried: done.length, total: list.length, firstTry, score: inGames * 3 + due + weak }
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.chapter - b.chapter)
}

/**
 * Puzzles to practise in a chapter: due first, then missed, then new; if all are clean, replay. Course order.
 * The unannounced "Recognize it" mix and the Boss are left for the chapter itself.
 */
export function practiceQueue(exercises: Ex[], progress: Progress, today: string, size = 10): PuzzleId[] {
  const rank = (e: Ex) => { const p = progress.puzzles.get(e.id); return !p ? 2 : isDue(p, today) ? 0 : !p.firstTry || p.lastResult !== 'clean' ? 1 : 3 }
  const sorted = exercises.filter((e) => !e.boss && e.section !== 'Recognize it').sort((a, b) => rank(a) - rank(b))
  const useful = sorted.filter((e) => rank(e) < 3)
  return (useful.length ? useful : sorted).slice(0, size).map((e) => e.id)
}

export function snapshot(o: { games: GameRecord[]; findings: Finding[]; exercises: Ex[]; progress: Progress; today: string; streak: number; dailyGoal: number; openChapters: number[] }) {
  const rating = playRating(o.games, levelElo, START_FEN)
  const course = new Set(o.exercises.map((e) => e.id))
  const done = [...o.progress.puzzles.values()].filter((p) => course.has(p.puzzleId)) // Rush solves are not course progress
  const suggested = suggestLevel(o.games)
  return {
    today: o.today,
    rating: { estimate: rating.games ? rating.rating : null, ratedGames: rating.games, provisional: rating.provisional,
      meaning: 'estimate from games against the computer; NOT a chess.com, Lichess or FIDE rating' },
    levels: LEVELS.map((l) => ({ level: l.n, label: l.label, roughElo: l.elo, record: recordByLevel(o.games, START_FEN).get(l.n) ?? null })),
    suggested,
    chesscom: chesscomStats(o.games).map(({ at, ...s }) => ({ ...s, ratingAsOf: at.slice(0, 10) })),
    chaptersNeedingWork: weakChapters(o.findings, o.exercises, o.progress, o.today).slice(0, 6).map((c) => ({ chapter: c.chapter, name: c.name, open: o.openChapters.includes(c.chapter), mistakesInGames: c.inGames, gamesWithSuchMistakes: c.gamesWithIt, due: c.due, tried: c.tried, total: c.total, firstTry: c.firstTry })),
    recentGames: recentGames(o.games, 5).map((g) => {
      const mine = o.findings.filter((f) => f.gameId === g.gameId)
      // opponents' usernames are other people's data: only their rating is sent
      const against = g.source ? { playedOn: g.source, speed: speedOf(g), opponentRating: g.opponent?.rating ?? null, opponentIsBot: isBot(g) } : { level: g.level }
      return { date: when(g).slice(0, 10), ...against, colour: g.color, result: g.result?.winner === null ? 'draw' : g.result?.winner === g.color ? 'win' : 'loss',
        how: g.result?.reason, moves: Math.ceil(g.moves.length / 2),
        mistakesFound: mine.length, mistakesWithoutChapter: mine.filter((f) => !f.motif).length, // the list below holds the 6 costliest
        mistakes: [...mine].sort((a, b) => b.lost - a.lost).slice(0, 6).map((f) => ({ move: `${f.move}${f.san}`, engineBest: f.best, pawnsLost: f.lost, fact: f.why,
          chapter: f.motif ? THEMES[f.motif.theme].chapter : null })) }
    }),
    puzzles: { solved: done.length, total: o.exercises.length, firstTryPercent: done.length ? Math.round((100 * done.filter((p) => p.firstTry).length) / done.length) : null,
      dueToday: done.filter((p) => isDue(p, o.today)).length, dayStreak: o.streak, dailyGoal: o.dailyGoal },
    chapterThemes: Object.fromEntries(o.openChapters.map((n) => [n, CHAPTER_THEMES[n]])),
    actions: [...o.openChapters.map((n) => `practise:${n}`), ...LEVELS.map((l) => `play:${l.n}`), 'drills'],
  }
}
export type Snapshot = ReturnType<typeof snapshot>

export type Part = { text: string } | { action: 'practise' | 'play'; n: number } | { action: 'drills' }

/** Split an AI reply into text and buttons. Only tokens the app offered become buttons. */
export function parseReply(reply: string, allowed: string[]): Part[] {
  const out: Part[] = []
  let last = 0
  for (const m of reply.matchAll(/\[\[(?:(practise|play):(\d+)|(drills))\]\]/g)) {
    const name = m[3] ?? `${m[1]}:${m[2]}`
    if (!allowed.includes(name)) continue
    out.push({ text: reply.slice(last, m.index) }, m[3] ? { action: 'drills' } : { action: m[1] as 'practise' | 'play', n: Number(m[2]) })
    last = m.index + m[0].length
  }
  out.push({ text: reply.slice(last) })
  return out.filter((p) => !('text' in p) || p.text !== '')
}

export type CoachEvent = { type: 'thinking'; text: string } | { type: 'text'; text: string } | { type: 'done' } | { type: 'error'; error: string }

export interface Answered { text: string; reasoning: string }

/** Read the server's answer line by line. Returns it all; throws if it fails or stops early. */
export async function readAnswer(body: ReadableStream<Uint8Array>, onUpdate: (so_far: Answered) => void): Promise<Answered> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let reasoning = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) throw new Error('the answer was cut off')
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const l of lines.filter(Boolean)) {
      const e = JSON.parse(l) as CoachEvent
      if (e.type === 'error') throw new Error(e.error)
      if (e.type === 'done') return { text: text.trim(), reasoning: reasoning.trim() }
      if (e.type === 'text') text += e.text
      else reasoning += e.text
      onUpdate({ text, reasoning })
    }
  }
}

/** While streaming, hide a button token that has not finished arriving. */
export const withoutPartialToken = (text: string) => text.replace(/\[(\[[a-z]*(:\d*)?\]?)?$/, '')

export type TextPart = { text: string } | { move: string; ply: number }

/**
 * Moves of the game on screen mentioned in a reply ("21.Ng2", "21...Nf3+") become links to that position.
 * Only moves that were really played at that number become links: hypothetical lines stay text.
 */
export function linkMoves(text: string, sans: string[], initialFen: string): TextPart[] {
  const [, turn, , , , n0] = initialFen.split(' ')
  const start = Number(n0) || 1, offset = turn === 'b' ? 1 : 0
  const out: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(/\b(\d+)(\.\.\.|…|\.)\s?(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?)/g)) {
    const i = (Number(m[1]) - start) * 2 + (m[2] === '.' ? 0 : 1) - offset
    const clean = (s: string) => s.replace(/[+#]/g, '')
    if (i < 0 || i >= sans.length || clean(sans[i]) !== clean(m[3])) continue
    out.push({ text: text.slice(last, m.index) }, { move: m[0], ply: i + 1 })
    last = m.index + m[0].length
  }
  out.push({ text: text.slice(last) })
  return out.filter((p) => !('text' in p) || p.text !== '')
}

/** Questions worth asking on each page (the selected mistake first on a game review). */
export function suggestionsFor(page: string, o: { game?: boolean; focus?: string | null; drillsDue?: number }): string[] {
  if (page === 'game') return [...(o.focus ? [`Why was ${o.focus} a mistake, and what should I have seen?`] : []), 'Review this game with me: the turning points and the one habit to work on.', 'Why did I lose this game?']
  if (page === 'stats') return ['Am I improving?', 'What is holding my rating back?']
  if (page === 'play') return ['Which level should I play, and should I use coach mode?', 'How should I use my games to improve?']
  if (page === 'learn') return ['Which chapter should I study next, and why?']
  if (page === 'review') return [`${o.drillsDue ? 'Which of my mistakes keep coming back?' : 'How do drills help me improve?'}`, 'What should I do today? I have 20 minutes.']
  return ['What should I do today? I have 20 minutes.', 'Make me a one-week programme: what to study, what to play, and how I will know it is working.', 'Why do I lose games?']
}
