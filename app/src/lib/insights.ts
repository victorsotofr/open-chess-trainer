/** Progress you can act on: your real rating curve, results by opening, and how often you blunder. */
import { Chess } from 'chess.js'
import type { GameRecord } from '@shared/game'
import { isBot, speedOf, type Speed } from './importPgn'
import { findMistakes, isCurrent, type PositionEval } from './mistakes'
import { openingOf } from './openings'

const real = (g: GameRecord) => g.source === 'chess.com' && g.status === 'finished' && !isBot(g) && !!g.endedAt
const when = (g: GameRecord) => g.endedAt ?? g.updatedAt

export function ratingSeries(games: GameRecord[], speed: Speed) {
  return games.filter((g) => real(g) && speedOf(g) === speed && g.myRating).sort((a, b) => when(a).localeCompare(when(b))).map((g) => ({ at: when(g), rating: g.myRating! }))
}

/** Results by opening and colour, from your imported games (bots excluded). */
export function openingResults(games: GameRecord[]) {
  const rows = new Map<string, { name: string; color: 'white' | 'black'; w: number; d: number; l: number }>()
  for (const g of games.filter(real)) {
    const c = new Chess()
    const sans: string[] = []
    for (const u of g.moves.slice(0, 12)) sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san)
    const name = openingOf(sans)?.name ?? 'Other'
    const key = `${g.color}:${name}`
    const r = rows.get(key) ?? { name, color: g.color, w: 0, d: 0, l: 0 }
    if (g.result!.winner === null) r.d++; else if (g.result!.winner === g.color) r.w++; else r.l++
    rows.set(key, r)
  }
  return [...rows.values()].sort((a, b) => b.w + b.d + b.l - (a.w + a.d + a.l))
}

/** Blunders (3+ pawns, position still undecided) per analysed game, oldest first. */
export function blunderHistory(games: GameRecord[], analyses: { gameId: string; movetime?: number; positions: (PositionEval | null)[] }[]) {
  const byId = new Map(analyses.map((a) => [a.gameId, a]))
  return games.filter((g) => (g.status === 'finished' || g.status === 'abandoned') && !isBot(g) && isCurrent(byId.get(g.gameId), g))
    .sort((a, b) => when(a).localeCompare(when(b)))
    .map((g) => {
      const pos = byId.get(g.gameId)!.positions
      const pov = g.color === 'white' ? 1 : -1
      return { gameId: g.gameId, at: when(g), blunders: findMistakes(g, pos).filter((m) => m.drop >= 300 && Math.abs(pov * pos[m.i]!.cp) < 500).length }
    })
}

export function blunderTrend(history: { blunders: number }[], n = 10) {
  const avg = (xs: { blunders: number }[]) => (xs.length ? Math.round((10 * xs.reduce((s, x) => s + x.blunders, 0)) / xs.length) / 10 : null)
  return { recent: avg(history.slice(-n)), before: avg(history.slice(-2 * n, -n)), clean: history.filter((x) => x.blunders === 0).length, games: history.length }
}
