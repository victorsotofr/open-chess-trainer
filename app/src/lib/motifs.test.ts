import { describe, expect, it } from 'vitest'
import type { MistakeFacts } from './explain'
import { motifOf } from './motifs'

// synthetic positions
const facts = (fenBefore: string, played: string, o: Partial<MistakeFacts> = {}): MistakeFacts =>
  ({ fenBefore, played, best: null, reply: null, mateAfter: null, mateBefore: null, ...o })

describe('motifOf', () => {
  it('mates', () => {
    const fen = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1'
    expect(motifOf(facts(fen, 'g1f2', { best: 'a1a8', mateBefore: 1 }))).toEqual({ theme: 'mate1', side: 'missed' })
    expect(motifOf(facts(fen, 'g1f2', { mateBefore: 2 }))).toEqual({ theme: 'mate2', side: 'missed' })
    expect(motifOf(facts(fen, 'g1f2', { mateBefore: 5 }))).toBeNull()
    expect(motifOf(facts(fen, 'g1f2', { mateAfter: -2 }))).toEqual({ theme: 'allowedMate', side: 'allowed' })
  })
  it('a piece moved where nothing defends it', () => {
    expect(motifOf(facts('4k3/8/4p3/8/8/2N5/8/4K3 w - - 0 1', 'c3d5', { reply: 'e6d5' }))).toEqual({ theme: 'hanging', side: 'allowed' })
  })
  it('a defended piece that is still lost in the exchange', () => {
    expect(motifOf(facts('4k3/8/4p3/8/8/2N5/8/3RK3 w - - 0 1', 'c3d5', { reply: 'e6d5' }))).toEqual({ theme: 'counting', side: 'allowed' })
  })
  it('an attacked piece left where it was', () => {
    expect(motifOf(facts('4k3/8/8/3n4/8/8/8/3RK3 b - - 0 1', 'e8e7', { reply: 'd1d5' }))).toEqual({ theme: 'threat', side: 'allowed' })
  })
  it('an even trade is not a hung piece', () => {
    expect(motifOf(facts('4k3/8/4p3/3n4/8/2N5/8/4K3 w - - 0 1', 'c3d5', { reply: 'e6d5' }))).toBeNull()
  })
  it('winning a pawn while losing a pawn elsewhere is not a loss', () => {
    expect(motifOf(facts('4k3/8/8/3p4/4P3/7r/7P/4K3 w - - 0 1', 'e4d5', { reply: 'h3h2' }))).toBeNull()
  })
  it('a free piece left on the board', () => {
    expect(motifOf(facts('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 'e1f2', { best: 'd1d5' }))).toEqual({ theme: 'hanging', side: 'missed' })
  })
  it('allowed and missed forks', () => {
    expect(motifOf(facts('4k3/8/8/8/1n6/8/7P/R3K3 w - - 0 1', 'h2h3', { reply: 'b4c2' }))).toEqual({ theme: 'fork', side: 'allowed' })
    expect(motifOf(facts('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'e1d2', { best: 'd5c7' }))).toEqual({ theme: 'fork', side: 'missed' })
  })
  it('a check that attacks nothing else is not a fork', () => {
    expect(motifOf(facts('4k3/8/8/3N4/8/8/8/4K3 w - - 0 1', 'e1d2', { best: 'd5f6' }))).toBeNull()
  })
  it('discovered check', () => {
    expect(motifOf(facts('4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1', 'a1b1', { best: 'e4c3' }))).toEqual({ theme: 'discovered', side: 'missed' })
  })
  it('a quiet inaccuracy stays unlabelled', () => {
    expect(motifOf(facts('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'a2a3', { best: 'e2e4', reply: 'e7e5' }))).toBeNull()
  })
})
