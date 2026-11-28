import { describe, expect, it } from 'vitest'
import { START_FEN, type GameRecord } from '@shared/game'
import { fold, type AttemptEvent } from '@shared/progress'
import { linkMoves, parseReply, practiceQueue, readAnswer, snapshot, withoutPartialToken, suggestLevel, weakChapters, type Finding } from './coach'

const game = (i: number, level: number, result: 'win' | 'loss'): GameRecord => ({ gameId: `g${i}`, schemaVersion: 2, status: 'finished', color: 'white', level,
  initialFen: START_FEN, timeControl: null, clocks: null, moves: ['e2e4', 'e7e5'], result: { winner: result === 'win' ? 'white' : 'black', reason: 'resignation' },
  startedAt: `2026-11-0${i}T10:00:00Z`, updatedAt: `2026-11-0${i}T10:00:00Z`, endedAt: `2026-11-0${i}T10:00:00Z` })
const attempt = (puzzleId: string, result: AttemptEvent['result']): AttemptEvent => ({ attemptId: `a${puzzleId}`, puzzleId, finishedAt: '2026-11-01T10:00:00Z', result,
  mistakes: result === 'clean' ? 0 : 1, hints: 0, ms: 1000, mode: 'test', solverMoves: 1, runId: 'r', runKind: 'chapter', dailyGoal: 10, deviceId: 'd' })

describe('suggestLevel', () => {
  it('starts low without games', () => expect(suggestLevel([]).level).toBe(2))
  it('stays while the record is not winning', () => expect(suggestLevel([game(1, 3, 'loss'), game(2, 3, 'loss'), game(3, 3, 'win')]).level).toBe(3))
  it('moves up after two wins and a winning record', () => expect(suggestLevel([game(1, 3, 'win'), game(2, 3, 'win')]).level).toBe(4))
  it('moves down after three straight losses', () => expect(suggestLevel([game(1, 3, 'loss'), game(2, 3, 'loss'), game(3, 3, 'loss')]).level).toBe(2))
})

const exercises = ['lichess:1', 'lichess:2', 'lichess:3', 'lichess:4'].map((id, i) => ({ id, chapter: i < 2 ? 1 : 3 }))
const progress = fold([attempt('lichess:1', 'clean'), attempt('lichess:2', 'failed')], 'UTC')

describe('what to practise', () => {
  it('ranks game mistakes above due puzzles', () => {
    const fork: Finding = { gameId: 'g', at: '', level: 3, move: '5.', san: 'a3', best: null, lost: 3, why: '', motif: { theme: 'fork', side: 'allowed' } }
    expect(weakChapters([fork], exercises, progress, '2026-11-10').map((c) => c.chapter)).toEqual([3, 1])
  })
  it('counts mistakes and the games they come from separately', () => {
    const hit = (gameId: string, move: string): Finding => ({ gameId, at: '', level: 3, move, san: 'a3', best: null, lost: 3, why: '', motif: { theme: 'fork', side: 'allowed' } })
    expect(weakChapters([hit('g1', '5.'), hit('g1', '9.'), hit('g2', '7.')], exercises, progress, '2026-11-10')[0]).toMatchObject({ inGames: 3, gamesWithIt: 2 })
  })
  it('queues due, then new, and skips clean ones', () => expect(practiceQueue(exercises, progress, '2026-11-10')).toEqual(['lichess:2', 'lichess:3', 'lichess:4']))
  it('leaves the unannounced mix and the boss to the chapter', () => expect(practiceQueue([{ id: 'lichess:8', chapter: 1, section: 'Recognize it' }, { id: 'lichess:9', chapter: 1, boss: true }, ...exercises], progress, '2026-11-10')).not.toContain('lichess:9'))
})

describe('snapshot', () => {
  it('sends statistics, not puzzle positions or solutions', () => {
    const book = exercises.map((e) => ({ ...e, hint: 'SECRET-HINT', fen: 'SECRET-FEN', solution: ['SECRET-MOVE'], solution_text: 'SECRET-TEXT', section: 'SECRET-SECTION' }))
    const s = snapshot({ games: [game(1, 3, 'win')], findings: [], exercises: book, progress, today: '2026-11-10', streak: 1, dailyGoal: 10, openChapters: [1, 3] })
    expect(JSON.stringify(s)).not.toContain('SECRET')
    expect(s.actions).toContain('practise:3')
    const withRush = snapshot({ games: [], findings: [], exercises: exercises.slice(1), progress, today: '2026-11-10', streak: 1, dailyGoal: 10, openChapters: [1] })
    expect(withRush.puzzles).toMatchObject({ solved: 1, total: 3 })
  })
})

describe('imported games', () => {
  it('sends the chess.com rating but never the opponent’s name', () => {
    const imported: GameRecord = { ...game(1, 0, 'win'), source: 'chess.com', opponent: { name: 'SECRET-OPPONENT', rating: 810 }, myRating: 829, timeControl: { baseMs: 600_000, incMs: 0 } }
    const s = snapshot({ games: [imported], findings: [], exercises, progress, today: '2026-11-10', streak: 1, dailyGoal: 10, openChapters: [1] })
    expect(JSON.stringify(s)).not.toContain('SECRET')
    expect(s.chesscom).toMatchObject([{ speed: 'rapid', rating: 829 }])
    expect(s.rating.ratedGames).toBe(0)
  })
})

describe('parseReply', () => {
  it('knows the drills button', () => expect(parseReply('Do [[drills]] first', ['drills'])).toEqual([{ text: 'Do ' }, { action: 'drills' }, { text: ' first' }]))
  it('turns only offered tokens into buttons', () => {
    expect(parseReply('Do [[practise:3]] then [[practise:9]].', ['practise:3'])).toEqual([{ text: 'Do ' }, { action: 'practise', n: 3 }, { text: ' then [[practise:9]].' }])
  })
})

const stream = (...chunks: string[]) => new ReadableStream<Uint8Array>({ start(c) { chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))); c.close() } })

describe('streamed answer', () => {
  it('builds reasoning and answer as they arrive, even when a line is split', async () => {
    const seen: string[] = []
    const out = await readAnswer(stream('{"type":"thinking","text":"hm"}\n{"type":"te', 'xt","text":"Play "}\n{"type":"text","text":"3."}\n{"type":"done"}\n'), (s) => seen.push(`${s.reasoning}|${s.text}`))
    expect(out).toEqual({ text: 'Play 3.', reasoning: 'hm' })
    expect(seen).toEqual(['hm|', 'hm|Play ', 'hm|Play 3.'])
  })
  it('fails on an error or a cut-off answer', async () => {
    await expect(readAnswer(stream('{"type":"error","error":"nope"}\n'), () => {})).rejects.toThrow('nope')
    await expect(readAnswer(stream('{"type":"text","text":"Pl"}\n'), () => {})).rejects.toThrow('cut off')
  })
  it('hides a half-arrived button token', () => {
    for (const partial of ['[', '[[', '[[pract', '[[practise:', '[[practise:5', '[[practise:5]']) expect(withoutPartialToken(`Do ${partial}`)).toBe('Do ')
    expect(withoutPartialToken('Do [[practise:5]]')).toBe('Do [[practise:5]]')
  })
})

describe('linkMoves', () => {
  const sans = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']
  it('links moves really played, not hypothetical ones', () => {
    expect(linkMoves('After 3...Nf6 4.Qxf7# it was over; 3...g6 held.', sans, START_FEN)).toEqual([
      { text: 'After ' }, { move: '3...Nf6', ply: 6 }, { text: ' ' }, { move: '4.Qxf7#', ply: 7 }, { text: ' it was over; 3...g6 held.' }])
  })
})
