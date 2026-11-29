/** Stockfish analysis of a played game, cached per game in IndexedDB. Shared by game review and the coach. */
import { createActor } from 'xstate'
import type { GameRecord } from '@shared/game'
import { engineMachine, type SearchResult } from '../machines/engine'
import { replayMoves } from '../machines/vsComputer'
import { db } from '../core/store'
import { drillsForGame } from './drills'
import { ANALYSIS_MS, type PositionEval } from './mistakes'
import { EngineUnavailable } from './judge'

/** Analyse every position once. Resolves null when aborted; rejects with EngineUnavailable if Stockfish cannot run (nothing is cached then). */
export async function analyseGame(game: GameRecord, signal: AbortSignal, onProgress?: (positions: (PositionEval | null)[]) => void) {
  const a = createActor(engineMachine, { input: {} })
  a.start()
  const out: (PositionEval | null)[] = []
  try {
    for (let i = 0; i <= game.moves.length; i++) {
      if (signal.aborted) return null
      const { g } = replayMoves(game.moves.slice(0, i), game.initialFen)
      if (g.isGameOver()) out.push(null)
      else {
        const id = `review:${game.gameId}:${i}`
        const r = await new Promise<SearchResult | null>((res, rej) => {
          const stop = () => { sub.unsubscribe(); fail.unsubscribe(); res(null) }
          const sub = a.on('RESULT', (e) => { if (e.result.id === id) { sub.unsubscribe(); fail.unsubscribe(); signal.removeEventListener('abort', stop); res(e.result) } })
          const fail = a.on('FAILED', (e) => { if (e.id === id) { sub.unsubscribe(); fail.unsubscribe(); signal.removeEventListener('abort', stop); rej(new EngineUnavailable(e.reason)) } })
          signal.addEventListener('abort', stop, { once: true })
          a.send({ type: 'SEARCH', req: { id, fen: g.fen(), movetime: ANALYSIS_MS, skill: 20 } })
        })
        if (!r) return null
        const sign = g.turn() === 'w' ? 1 : -1
        const mate = r.score?.mate !== undefined && r.score?.mate !== null ? r.score.mate : null
        out.push({ cp: sign * (mate !== null ? Math.sign(mate) * 1000 : r.score?.cp ?? 0), mate: mate !== null ? sign * mate : null, best: r.bestmove, pv: r.pv })
      }
      onProgress?.([...out])
    }
    await db.analysis.put({ gameId: game.gameId, movetime: ANALYSIS_MS, positions: out })
    await drillsForGame(game, out)
    return out
  } finally { a.stop() }
}
