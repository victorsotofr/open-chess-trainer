import { describe, expect, it } from 'vitest'
import { START_FEN, type GameRecord } from '@shared/game'
import { blunderTrend, openingResults, ratingSeries } from './insights'

const g = (i: number, rating: number, moves: string[], win: boolean, name = 'opp'): GameRecord => ({ gameId: `g${i}`, schemaVersion: 2, status: 'finished', color: 'white', level: 0,
  initialFen: START_FEN, timeControl: { baseMs: 600_000, incMs: 0 }, clocks: null, moves, result: { winner: win ? 'white' : 'black', reason: 'resignation' },
  startedAt: '', updatedAt: `2026-01-0${i}`, endedAt: `2026-01-0${i}`, source: 'chess.com', opponent: { name, rating: 800 }, myRating: rating })

describe('insights', () => {
  const games = [g(2, 820, ['e2e4', 'e7e5'], true), g(1, 800, ['e2e4', 'c7c5'], false), g(3, 900, ['e2e4', 'e7e5'], true, 'x-BOT')]
  it('rating curve in time order, without bots', () => expect(ratingSeries(games, 'rapid').map((p) => p.rating)).toEqual([800, 820]))
  it('results by opening', () => expect(openingResults(games)).toEqual(expect.arrayContaining([
    { name: "King's Pawn Game", color: 'white', w: 1, d: 0, l: 0 }, { name: 'Sicilian Defense', color: 'white', w: 0, d: 0, l: 1 }])))
  it('blunders per game, recent against before', () => expect(blunderTrend([2, 2, 0, 1].map((b) => ({ blunders: b })), 2)).toEqual({ recent: 0.5, before: 2, clean: 1, games: 4 }))
})
