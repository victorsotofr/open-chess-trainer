// Regression tests for the sync state machine's network side (docs/state-machines.md, S1/S4).
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Dexie from 'dexie'
import { db, importProgress, saveGame } from './store'
import { flush } from './sync'
import { START_FEN, type GameRecord } from '@shared/game'
import type { DrillRecord } from '@shared/drills'

const game = (moves: string[], updatedAt: string, status: GameRecord['status'] = 'active'): GameRecord => ({
  gameId: 'g1', schemaVersion: 2, status, color: 'white', level: 3, initialFen: START_FEN, timeControl: null, clocks: null, moves,
  result: status === 'finished' ? { winner: 'white', reason: 'resignation' } : null, startedAt: '2026-11-29T10:00:00.000Z', updatedAt, endedAt: null,
})
const drill = (box: number, updatedAt: string): DrillRecord => ({
  schemaVersion: 1, drillId: 'g1:4', gameId: 'g1', ply: 4, fen: START_FEN, played: 'e2e4', best: 'd2d4', bestCp: 30, drop: 200, theme: null,
  source: null, box, due: null, attempts: 0, lastResult: null, lastAttemptAt: null, status: 'active', createdAt: updatedAt, updatedAt,
})

type Handler = (path: string, init?: RequestInit) => Promise<unknown> | unknown
/** Fake server: empty pulls, everything acked; `onPost` runs while a push is in flight. */
function server(onPost: Record<string, Handler> = {}) {
  const pushed: Record<string, unknown[]> = {}
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'http://x')
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, { attemptId?: string; gameId?: string; drillId?: string }[]>
      const [kind, list] = Object.entries(body)[0]
      ;(pushed[kind] ??= []).push(...list)
      await onPost[url.pathname]?.(path, init)
      return json({ acked: list.map((x) => x.drillId ?? x.attemptId ?? x.gameId) })
    }
    if (url.pathname === '/api/progress') return json({ events: [], cursor: 0, more: false, profile: null })
    if (url.pathname === '/api/games') return json({ games: [], cursor: '', more: false })
    if (url.pathname === '/api/drills') return json({ drills: [], cursor: '', more: false })
    return json({ ok: true })
  })
  return pushed
}

beforeEach(async () => { db.close(); await Dexie.delete('open-chess-trainer'); await db.open() })
afterEach(() => vi.unstubAllGlobals())

describe('flush: acknowledgements never hide a newer local version', () => {
  it('a game that changes while its push is in flight stays unsynced (the newer version is pushed next time)', async () => {
    await saveGame(game(['e2e4'], '2026-11-29T10:00:01.000Z'))
    // the game ends while the active version is on the wire
    server({ '/api/games': () => saveGame(game(['e2e4', 'e7e5'], '2026-11-29T10:00:02.000Z', 'finished')) })
    await flush()
    const local = await db.gamesV2.get('g1')
    expect(local!.status).toBe('finished')
    expect(local!.synced).toBe(false)
    // next flush pushes the finished game
    const pushed = server()
    await flush()
    expect((pushed.games as GameRecord[]).map((g) => g.status)).toEqual(['finished'])
    expect((await db.gamesV2.get('g1'))!.synced).toBe(true)
  })

  it('a drill reviewed while its push is in flight stays unsynced', async () => {
    await db.drills.put({ ...drill(1, '2026-11-29T10:00:01.000Z'), synced: false })
    server({ '/api/drills': () => db.drills.put({ ...drill(2, '2026-11-29T10:00:02.000Z'), synced: false }) })
    await flush()
    expect((await db.drills.get('g1:4'))!.synced).toBe(false)
  })

  it('an unchanged game is marked synced after its push', async () => {
    await saveGame(game(['e2e4'], '2026-11-29T10:00:01.000Z'))
    server()
    await flush()
    expect((await db.gamesV2.get('g1'))!.synced).toBe(true)
  })
})

describe('import: restored events reach the server', () => {
  it('imported events are queued in the outbox and pushed', async () => {
    const ev = { attemptId: 'imp-1', puzzleId: 't:1', finishedAt: '2026-11-01T10:00:00Z', result: 'clean', mistakes: 0, hints: 0, ms: 1000,
      mode: 'test', solverMoves: 1, runId: 'r', runKind: 'chapter', dailyGoal: 10, deviceId: 'old' }
    await importProgress(JSON.stringify({ app: 'open-chess-trainer', version: 2, events: [ev], settings: [] }))
    expect(await db.outbox.count()).toBe(1)
    const pushed = server()
    await flush()
    expect((pushed.events as { attemptId: string }[]).map((e) => e.attemptId)).toEqual(['imp-1'])
    expect(await db.outbox.count()).toBe(0)
  })
})

describe('flush: a stopped sync stops (sign-out, DISABLE)', () => {
  it('aborting mid-flush writes nothing more locally and sends no further request', async () => {
    await saveGame(game(['e2e4'], '2026-11-29T10:00:01.000Z'))
    const ctl = new AbortController()
    const calls: string[] = []
    server({ '/api/games': () => ctl.abort() })
    const real = globalThis.fetch
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) => { calls.push(`${init?.method ?? 'GET'} ${path.split('?')[0]}`); return real(path, init) })
    await expect(flush(ctl.signal)).rejects.toThrow()
    expect(calls.at(-1)).toBe('POST /api/games') // no games pull, no drills
    expect((await db.gamesV2.get('g1'))!.synced).toBe(false) // the ack after the abort is not applied
  })
})

