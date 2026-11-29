/** One Stockfish worker that evaluates positions one at a time (for drills and coach games). */
import { createActor } from 'xstate'
import { engineMachine, type SearchResult } from '../machines/engine'

export class EngineUnavailable extends Error {}

export interface Judge { evaluate: (fen: string, movetime?: number) => Promise<{ cp: number; best: string }>; stop: () => void }

/** cp is from the side to move (mate = ±1000). */
export function createJudge(): Judge {
  const a = createActor(engineMachine, { input: {} })
  a.start()
  let chain: Promise<unknown> = Promise.resolve()
  let n = 0
  const run = (fen: string, movetime: number) => new Promise<{ cp: number; best: string }>((res, rej) => {
    const id = `judge:${++n}`
    // the engine could not start or crashed: reject, never answer with a made-up evaluation
    const fail = a.on('FAILED', (e) => { if (e.id === id) { sub.unsubscribe(); fail.unsubscribe(); rej(new EngineUnavailable(e.reason)) } })
    const sub = a.on('RESULT', (e: { result: SearchResult }) => {
      if (e.result.id !== id) return
      sub.unsubscribe()
      fail.unsubscribe()
      const s = e.result.score
      res({ cp: s?.mate !== undefined && s.mate !== null ? Math.sign(s.mate) * 1000 : s?.cp ?? 0, best: e.result.bestmove })
    })
    a.send({ type: 'SEARCH', req: { id, fen, movetime, skill: 20 } })
  })
  return {
    evaluate: (fen, movetime = 700) => { const p = chain.then(() => run(fen, movetime)); chain = p.catch(() => {}); return p },
    stop: () => a.stop(),
  }
}
