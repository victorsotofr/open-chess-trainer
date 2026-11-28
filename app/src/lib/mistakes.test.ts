import { describe, expect, it } from 'vitest'
import { START_FEN } from '@shared/game'
import { findMistakes, type PositionEval } from './mistakes'

const at = (cp: number, best: string): PositionEval => ({ cp, mate: null, best, pv: [] })
const game = { initialFen: START_FEN, moves: ['a2a3', 'e7e5'], color: 'white' as const }

describe('findMistakes', () => {
  it('flags your moves that lose at least 1.2 pawns', () => {
    expect(findMistakes(game, [at(0, 'e2e4'), at(-150, 'e7e5'), at(-150, 'g1f3')]).map((m) => [m.i, m.kind])).toEqual([[0, 'mistake']])
  })
  it('never flags the engine’s own first choice', () => {
    expect(findMistakes(game, [at(0, 'a2a3'), at(-150, 'e7e5'), at(-150, 'g1f3')])).toEqual([])
  })
})
