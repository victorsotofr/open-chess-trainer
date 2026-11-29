import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

vi.mock('../../node_modules/stockfish/bin/stockfish-18-lite-single.js?url', () => ({ default: 'sf.js' }))
vi.mock('../../node_modules/stockfish/bin/stockfish-18-lite-single.wasm?url', () => ({ default: 'sf.wasm' }))
const { engineMachine } = await import('./engine')
import type { EngineFactory, SearchResult } from './engine'

/** Fake UCI engine: answers handshake; `go` replies asynchronously with a move derived from the fen. */
function fake(log: string[]): EngineFactory {
  return (onLine) => {
    let fen = ''
    let pending: ReturnType<typeof setTimeout> | null = null
    const finish = () => { onLine('info depth 5 multipv 1 score cp 42 pv e2e4 e7e5'); onLine(`bestmove ${fen.startsWith('8/') ? 'a1a2' : 'e2e4'}`); pending = null }
    return {
      post: (c) => {
        log.push(c)
        if (c === 'uci') setTimeout(() => onLine('uciok'))
        else if (c === 'isready') setTimeout(() => onLine('readyok'))
        else if (c.startsWith('position fen ')) fen = c.slice(13)
        else if (c.startsWith('go')) pending = setTimeout(finish, 20)
        else if (c === 'stop' && pending) { clearTimeout(pending); finish() }
      },
      terminate: () => {},
    }
  }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

function start() {
  const log: string[] = []
  const actor = createActor(engineMachine, { input: { factory: fake(log) } })
  const results: SearchResult[] = []
  actor.on('RESULT', (e) => results.push(e.result))
  actor.start()
  return { actor, log, results }
}

describe('engine', () => {
  it('boots, searches, and returns the result with its request id', async () => {
    const { actor, results, log } = start()
    actor.send({ type: 'SEARCH', req: { id: 'r1', fen: 'start-fen', depth: 5, skill: 3 } })
    await tick(60)
    expect(results).toEqual([{ id: 'r1', bestmove: 'e2e4', score: { cp: 42, mate: undefined }, pv: ['e2e4', 'e7e5'] }])
    expect(log).toContain('setoption name Skill Level value 3')
    expect(actor.getSnapshot().value).toBe('ready')
  })
  it('a newer request supersedes the running one: the stale result is never delivered', async () => {
    const { actor, results } = start()
    await tick(5)
    actor.send({ type: 'SEARCH', req: { id: 'old', fen: 'start-fen', depth: 20 } })
    await tick(5)
    actor.send({ type: 'SEARCH', req: { id: 'new', fen: '8/8/8/8/8/8/8/K6k w - - 0 1', depth: 5 } })
    await tick(80)
    expect(results.map((r) => r.id)).toEqual(['new'])
    expect(results[0].bestmove).toBe('a1a2')
  })
  it('cancel drops the result', async () => {
    const { actor, results } = start()
    await tick(5)
    actor.send({ type: 'SEARCH', req: { id: 'x', fen: 'start-fen', depth: 20 } })
    await tick(5)
    actor.send({ type: 'CANCEL' })
    await tick(60)
    expect(results).toEqual([])
    expect(actor.getSnapshot().value).toBe('ready')
  })
  it('limited strength uses UCI_Elo', async () => {
    const { actor, log } = start()
    actor.send({ type: 'SEARCH', req: { id: 'e', fen: 'start-fen', movetime: 10, elo: 1500 } })
    await tick(60)
    expect(log).toContain('setoption name UCI_Elo value 1500')
  })

  it('CANCEL while booting drops the queued request (nothing is searched once ready)', async () => {
    const { actor, results, log } = start()
    actor.send({ type: 'SEARCH', req: { id: 'q', fen: 'start-fen', depth: 5 } })
    actor.send({ type: 'CANCEL' })
    await tick(60)
    expect(results).toEqual([])
    expect(log.some((c) => c.startsWith('go'))).toBe(false)
    expect(actor.getSnapshot().value).toBe('ready')
  })

  it('an engine that never boots fails every request instead of leaving callers waiting', async () => {
    const silent: EngineFactory = () => ({ post: () => {}, terminate: () => {} })
    const actor = createActor(engineMachine.provide({ delays: { BOOT_TIMEOUT: 30 } }), { input: { factory: silent } })
    const failed: string[] = []
    actor.on('FAILED', (e) => failed.push(e.id))
    actor.start()
    actor.send({ type: 'SEARCH', req: { id: 'a', fen: 'start-fen' } })
    await tick(60)
    expect(actor.getSnapshot().value).toBe('failed')
    expect(failed).toEqual(['a'])
    actor.send({ type: 'SEARCH', req: { id: 'b', fen: 'start-fen' } })
    expect(failed).toEqual(['a', 'b'])
  })

  it('a worker error during a search fails that request', async () => {
    let crash: ((r: string) => void) | undefined
    const crashing: EngineFactory = (onLine, onError) => {
      crash = onError
      return { post: (c) => { if (c === 'uci') setTimeout(() => onLine('uciok')); else if (c === 'isready') setTimeout(() => onLine('readyok')) }, terminate: () => {} }
    }
    const actor = createActor(engineMachine, { input: { factory: crashing } })
    const failed: { id: string; reason: string }[] = []
    actor.on('FAILED', (e) => failed.push({ id: e.id, reason: e.reason }))
    actor.start()
    await tick(10)
    actor.send({ type: 'SEARCH', req: { id: 'x', fen: 'start-fen', depth: 5 } })
    expect(actor.getSnapshot().value).toBe('searching')
    crash!('wasm out of memory')
    expect(failed).toEqual([{ id: 'x', reason: 'wasm out of memory' }])
  })

  it('a factory that throws (no Worker support) fails cleanly', async () => {
    const actor = createActor(engineMachine, { input: { factory: () => { throw new Error('Worker is not defined') } } })
    const failed: string[] = []
    actor.on('FAILED', (e) => failed.push(e.id))
    actor.start()
    actor.send({ type: 'SEARCH', req: { id: 'z', fen: 'start-fen' } })
    expect(failed).toEqual(['z'])
  })
})

