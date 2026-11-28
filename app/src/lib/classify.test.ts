import { describe, expect, it } from 'vitest'
import { START_FEN } from '@shared/game'
import type { PositionEval } from './mistakes'
import { classifyGame, keyMoments, moveAccuracy, summary } from './classify'
import { openingOf } from './openings'

const at = (cp: number, best: string, mate: number | null = null): PositionEval => ({ cp, mate, best, pv: [] })

describe('classifyGame', () => {
  // synthetic: 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#
  const game = { initialFen: START_FEN, moves: ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4', 'g8f6', 'h5f7'] }
  const positions = [at(20, 'e2e4'), at(20, 'e7e5'), at(20, 'g1f3'), at(-30, 'b8c6'), at(-30, 'g1f3'), at(-30, 'g7g6'), at(1000, 'h5f7', 1), null]
  const moves = classifyGame(game, positions)
  it('marks book moves, the blunder and the mate', () => {
    expect(moves.map((m) => m.cls)).toEqual(['book', 'book', 'inaccuracy', 'best', 'good', 'blunder', 'great'])
    expect(moves[6].note).toBe('Checkmate.')
  })
  it('sums up accuracy and picks the key moments', () => {
    const s = summary(moves)
    expect(s.black.counts.blunder).toBe(1)
    expect(s.white.accuracy!).toBeGreaterThan(s.black.accuracy!)
    expect(keyMoments(moves, 'black').map((m) => m.san)).toEqual(['Nf6'])
  })
  it('accuracy is 100 for a move that loses nothing', () => expect(moveAccuracy(50, 50)).toBeCloseTo(100, 0))
})

describe('openingOf', () => {
  it('takes the longest known line', () => expect(openingOf(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3'])).toEqual({ name: 'Giuoco Piano', plies: 6 }))
  it('knows nothing about unusual first moves', () => expect(openingOf(['a4'])).toBeNull())
})
