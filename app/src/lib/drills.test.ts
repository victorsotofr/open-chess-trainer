import { describe, expect, it } from 'vitest'
import { START_FEN, type GameRecord } from '@shared/game'
import type { PositionEval } from './mistakes'
import { drillsFrom, judgeMove } from './drills'

const at = (cp: number, best: string): PositionEval => ({ cp, mate: null, best, pv: [] })
const game: GameRecord = { gameId: 'g', schemaVersion: 2, status: 'finished', color: 'white', level: 3, initialFen: START_FEN, timeControl: null, clocks: null,
  moves: ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5e5', 'c6e5'], result: { winner: 'black', reason: 'resignation' }, startedAt: '', updatedAt: '', endedAt: '' }

describe('drills', () => {
  it('drills mistakes made while the game was undecided', () => {
    const d = drillsFrom(game, [at(20, 'e2e4'), at(20, 'e7e5'), at(20, 'g1f3'), at(0, 'b8c6'), at(0, 'f1c4'), at(-800, 'c6e5'), at(-800, 'd2d4')], '2026-01-01T00:00:00Z')
    expect(d).toHaveLength(1)
    expect(d[0]).toMatchObject({ drillId: 'g:4', played: 'h5e5', best: 'f1c4', bestCp: 0, box: 1, due: '2026-01-01' })
  })
  it('ignores mistakes in positions that were already lost', () => {
    expect(drillsFrom(game, [at(-600, 'e2e4'), at(-600, 'e7e5'), at(-600, 'd1h5'), at(-600, 'b8c6'), at(-600, 'f1c4'), at(-1000, 'c6e5'), at(-1000, 'd2d4')])).toHaveLength(0)
  })
  it('accepts moves close to the best, refuses the one played', () => {
    const d = { best: 'f1c4', played: 'h5e5', bestCp: 0 }
    expect(judgeMove(d, 'f1c4', null)).toBe(true)
    expect(judgeMove(d, 'h5e5', null)).toBe(false)
    expect(judgeMove(d, 'g1f3', 40)).toBe(true)
    expect(judgeMove(d, 'a2a3', 150)).toBe(false)
  })
})
