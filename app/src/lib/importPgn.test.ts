import { describe, expect, it } from 'vitest'
import { START_FEN, isGameRecord } from '@shared/game'
import { playRating } from '@shared/rating'
import { chesscomStats, guessUsername, importPgn } from './importPgn'

// synthetic games and names
const pgn = (white: string, black: string, result: string, termination: string, extra = '') => `[Event "Live Chess"]
[White "${white}"]
[Black "${black}"]
[Result "${result}"]
[WhiteElo "800"]
[BlackElo "820"]
[TimeControl "600"]
[Date "2026.01.02"]
[EndTime "10:00:00 GMT+0000"]
[Termination "${termination}"]
${extra}
1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# ${result}
`
const file = [pgn('me', 'other', '1-0', 'me a gagné par échec et mat'), pgn('third', 'me', '1-0', 'third won by resignation'), pgn('me', 'x-BOT', '1-0', 'me won by checkmate'),
  pgn('me', 'other', '1-0', 'me won', '[Variant "Chess960"]')].join('\n')

describe('chess.com import', () => {
  it('finds your username', () => expect(guessUsername(file)).toBe('me'))
  it('reads colour, result, ending and moves; skips variants', () => {
    const r = importPgn(file, 'Me')
    expect(r.skipped).toBe(1)
    expect(r.games.map((g) => [g.color, g.result!.winner, g.result!.reason, g.moves.length])).toEqual([['white', 'white', 'checkmate', 7], ['black', 'white', 'resignation', 7], ['white', 'white', 'checkmate', 7]])
    expect(r.games.every(isGameRecord)).toBe(true)
    expect(r.games[0]).toMatchObject({ source: 'chess.com', myRating: 800, opponent: { name: 'other', rating: 820 } })
  })
  it('reads one-digit hours', () => {
    const early = pgn('me', 'other', '1-0', 'me won by checkmate').replace('10:00:00', '9:27:34')
    expect(importPgn(early, 'me').games[0].endedAt).toBe('2026-01-02T09:27:34.000Z')
  })
  it('gives the same ids on a second import', () => expect(importPgn(file, 'me').games.map((g) => g.gameId)).toEqual(importPgn(file, 'me').games.map((g) => g.gameId)))
  it('never counts toward the rating against the computer', () => expect(playRating(importPgn(file, 'me').games, () => 950, START_FEN).games).toBe(0))
  it('sums up by time control without bot games', () => expect(chesscomStats(importPgn(file, 'me').games)).toMatchObject([{ speed: 'rapid', games: 2, w: 1, l: 1, endings: { resignation: 1 } }]))
})
