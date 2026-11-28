import { describe, expect, it } from 'vitest'
import { START_FEN, type GameRecord } from '@shared/game'
import type { PositionEval } from './mistakes'
import { lessonAt, playLine, reviewFacts, written } from './review'

// synthetic: 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? Nxe5
const game: GameRecord = { gameId: 'g', schemaVersion: 2, status: 'finished', color: 'white', level: 3, initialFen: START_FEN, timeControl: null, clocks: null,
  moves: ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5e5', 'c6e5'], result: { winner: 'black', reason: 'resignation' }, startedAt: '', updatedAt: '', endedAt: '' }
const at = (cp: number, ...pv: string[]): PositionEval => ({ cp, mate: null, best: pv[0], pv })
const positions = [at(20, 'e2e4'), at(20, 'e7e5'), at(20, 'g1f3'), at(0, 'b8c6'), at(0, 'f1c4', 'g8f6'), at(-800, 'c6e5', 'd2d4'), at(-800, 'd2d4')]

describe('game review facts', () => {
  it('shows what the move allows and what was better', () => {
    const l = lessonAt(game, positions, 4)!
    expect(l.move).toBe('3.Qxe5+')
    expect(written(l.punished)).toBe('3.Qxe5+ Nxe5 4.d4')
    expect(l.punished.material).toBe(-8)
    expect(written(l.better)).toBe('3.Bc4 Nf6')
  })
  it('gives no material count when a line stops mid-exchange', () => {
    expect(playLine(l0(), ['h5e5'], 'w').material).toBeNull()
  })
  it('lists the mistakes with the one asked about', () => {
    const f = reviewFacts(game, positions, 4)
    expect(f).toMatchObject({ mistakesFound: 1, focus: '3.Qxe5+', result: 'you lost' })
    expect(f.mistakes[0].hypotheticalEngineLineAfterYourMove.line).toBe('3.Qxe5+ Nxe5 4.d4')
    expect(f.mistakes[0].actuallyPlayedNext).toBe('3.Qxe5+ Nxe5') // what happened is kept apart from what could
    expect(f.score.startsWith('1.e4 e5 2.Qh5')).toBe(true)
  })
})

function l0() { return lessonAt(game, positions, 4)!.better.frames[0].fen }

describe('moments to replay', () => {
  it('keeps the five costliest, in game order', async () => {
    const { momentsOf } = await import('./learn')
    const issues = [5, 1, 9, 3, 7, 2].map((d, k) => ({ i: k * 2, drop: d * 100 })) as unknown as Parameters<typeof momentsOf>[0]
    expect(momentsOf(issues).map((m) => m.i)).toEqual([0, 4, 6, 8, 10])
  })
})
