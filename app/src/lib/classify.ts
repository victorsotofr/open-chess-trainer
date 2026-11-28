/**
 * Every move of a game, classified from the engine analysis like a game report: book, best, great,
 * good, inaccuracy, mistake, blunder, plus an accuracy per side. Accuracy is this app's formula
 * (win-probability loss per move, as published by Lichess), so it will not match chess.com's.
 */
import { Chess, type Move } from 'chess.js'
import type { GameRecord } from '@shared/game'
import type { PositionEval } from './mistakes'
import { captureGain } from './motifs'
import { openingOf } from './openings'

export type MoveClass = 'book' | 'great' | 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder'
export interface Classified { ply: number; side: 'white' | 'black'; san: string; to: string; cls: MoveClass; drop: number; accuracy: number; note: string | null }

/** "Nf3 is …" */
export const PHRASE: Record<MoveClass, string> = { book: 'a book move', great: 'a great move', best: 'the best move', good: 'a good move', inaccuracy: 'an inaccuracy', mistake: 'a mistake', blunder: 'a blunder' }

export const CLASS_INFO: Record<MoveClass, { sym: string; label: string; color: string }> = {
  book: { sym: '≡', label: 'Book', color: 'var(--muted)' },
  great: { sym: '!', label: 'Great', color: 'var(--accent)' },
  best: { sym: '★', label: 'Best', color: 'var(--good)' },
  good: { sym: '✓', label: 'Good', color: 'var(--good)' },
  inaccuracy: { sym: '?!', label: 'Inaccuracy', color: '#e0b000' },
  mistake: { sym: '?', label: 'Mistake', color: 'var(--info)' },
  blunder: { sym: '??', label: 'Blunder', color: 'var(--bad)' },
}

const NAMES: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
export const winPct = (cp: number) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
export const moveAccuracy = (before: number, after: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * (winPct(before) - winPct(after))) - 3.1669))

export function classifyGame(game: Pick<GameRecord, 'initialFen' | 'moves'>, positions: (PositionEval | null)[]): Classified[] {
  const g = new Chess(game.initialFen)
  const sans: string[] = []
  const out: Classified[] = []
  game.moves.forEach((u, i) => {
    const fenBefore = g.fen()
    const side = g.turn() === 'w' ? 'white' as const : 'black' as const
    const sign = side === 'white' ? 1 : -1
    const m: Move = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
    sans.push(m.san)
    const a = positions[i], b = positions[i + 1]
    if (!a) return
    const before = sign * a.cp
    const after = b ? sign * b.cp : g.isCheckmate() ? 1000 : 0
    const drop = Math.max(0, before - after)
    const accuracy = moveAccuracy(before, after)
    const book = i < (openingOf(sans)?.plies ?? 0) && game.initialFen === new Chess().fen()
    let cls: MoveClass = book ? 'book' : a.best === u ? 'best' : drop < 50 ? 'good' : drop < 120 ? 'inaccuracy' : drop < 300 ? 'mistake' : 'blunder'
    let note: string | null = null
    if (!book && drop < 50) {
      const gain = captureGain(fenBefore, m)
      if (g.isCheckmate()) { cls = 'great'; note = 'Checkmate.' }
      else if (gain >= 2 && m.captured) { cls = 'great'; note = `You captured a free ${NAMES[m.captured]}.` }
      else if (a.mate !== null && sign * a.mate > 0 && b?.mate !== null && b && sign * b.mate! > 0) note = `Keeps the forced mate (mate in ${Math.abs(b.mate!)}).`
    }
    out.push({ ply: i, side, san: m.san, to: m.to, cls, drop, accuracy, note })
  })
  return out
}

export function summary(moves: Classified[]) {
  const of = (side: 'white' | 'black') => {
    const list = moves.filter((m) => m.side === side)
    const counts = Object.fromEntries((Object.keys(CLASS_INFO) as MoveClass[]).map((c) => [c, list.filter((m) => m.cls === c).length])) as Record<MoveClass, number>
    return { accuracy: list.length ? Math.round(10 * list.reduce((s, m) => s + m.accuracy, 0) / list.length) / 10 : null, counts }
  }
  return { white: of('white'), black: of('black') }
}

/** The moments worth stepping through in a guided review: your great moves and your mistakes. */
export const keyMoments = (moves: Classified[], you: 'white' | 'black') => moves.filter((m) => m.side === you && (m.cls === 'great' || m.cls === 'mistake' || m.cls === 'blunder'))
