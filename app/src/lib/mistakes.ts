/** Your mistakes in a played game, from the cached engine analysis (one entry per position, White's point of view). */
import { Chess } from 'chess.js'
import type { GameRecord } from '@shared/game'
import type { MistakeFacts } from './explain'

export interface PositionEval { cp: number; mate: number | null; best: string; pv: string[] }

/**
 * Engine time per position. A fixed depth of 10 missed real blunders (a piece walking into a trap);
 * half a second reaches about depth 20 in the browser, roughly 20 s for a 23-move game.
 */
export const ANALYSIS_MS = 500

/** A cached analysis counts only if it covers every position with today's budget. */
export const isCurrent = (a: { movetime?: number; positions: unknown[] } | null | undefined, game: { moves: string[] }) =>
  !!a && (a.movetime ?? 0) >= ANALYSIS_MS && a.positions.length === game.moves.length + 1

export interface Mistake { i: number; kind: 'mistake' | 'blunder'; drop: number; best: string; facts: MistakeFacts }

/** Your moves that lost at least 1.2 pawns (mistake) or 3 (blunder), from your side's point of view. */
export function findMistakes(game: Pick<GameRecord, 'initialFen' | 'moves' | 'color'>, positions: (PositionEval | null)[]): Mistake[] {
  const g = new Chess(game.initialFen)
  const mine = game.color === 'white' ? 'w' : 'b'
  const pov = game.color === 'white' ? 1 : -1
  const out: Mistake[] = []
  game.moves.forEach((u, i) => {
    const fenBefore = g.fen()
    const turn = g.turn()
    g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })
    const a = positions[i], b = positions[i + 1]
    // playing the engine's own first choice is never your mistake (a shallow-search swing)
    if (turn !== mine || !a || !b || a.best === u) return
    const drop = pov * (a.cp - b.cp)
    if (drop < 120) return
    out.push({ i, kind: drop >= 300 ? 'blunder' : 'mistake', drop, best: a.best, facts: { fenBefore, played: u, best: a.best,
      reply: b.best || null, mateAfter: b.mate !== null ? pov * b.mate : null, mateBefore: a.mate !== null && pov * a.mate > 0 ? pov * a.mate : null } })
  })
  return out
}
