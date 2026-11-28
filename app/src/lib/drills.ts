/** Your game mistakes as drills: which ones, how a new move is judged, and recording an attempt. */
import { Chess } from 'chess.js'
import { dayIn } from '@shared/progress'
import { scheduleDrill, type DrillRecord } from '@shared/drills'
import type { GameRecord } from '@shared/game'
import { db, getProfile } from '../core/store'
import { findMistakes, type PositionEval } from './mistakes'
import { motifOf } from './motifs'

/** Mistakes and blunders made while the game was still undecided (within 5 pawns): those are worth drilling. */
export function drillsFrom(game: GameRecord, positions: (PositionEval | null)[], now = new Date().toISOString(), today = now.slice(0, 10)): DrillRecord[] {
  const pov = game.color === 'white' ? 1 : -1
  return findMistakes(game, positions).filter((m) => Math.abs(pov * positions[m.i]!.cp) < 500 && m.best && m.best !== game.moves[m.i]).map((m) => ({
    schemaVersion: 1, drillId: `${game.gameId}:${m.i}`, gameId: game.gameId, ply: m.i, fen: m.facts.fenBefore, played: game.moves[m.i], best: m.best,
    bestCp: pov * positions[m.i]!.cp, drop: Math.round(m.drop), theme: motifOf(m.facts)?.theme ?? null, source: game.source ?? null,
    box: 1, due: today, attempts: 0, lastResult: null, lastAttemptAt: null, createdAt: now, updatedAt: now, status: 'active',
  }))
}

/** Add drills that do not exist yet (never resets progress on an existing one). */
export async function ensureDrills(list: DrillRecord[]) {
  if (!list.length) return
  await db.transaction('rw', db.drills, async () => {
    for (const d of list) if (!(await db.drills.get(d.drillId))) await db.drills.put({ ...d, synced: false })
  })
}

export async function drillsForGame(game: GameRecord, positions: (PositionEval | null)[]) {
  const tz = (await getProfile()).timeZone
  const now = new Date().toISOString()
  await ensureDrills(drillsFrom(game, positions, now, dayIn(now, tz)))
}

/**
 * Is `uci` a good answer? `cpAfter` is the engine's evaluation after it, from the opponent's side.
 * Good = within 0.6 pawns of the engine's best, or keeps a forced mate.
 */
export function judgeMove(d: Pick<DrillRecord, 'best' | 'played' | 'bestCp'>, uci: string, cpAfter: number | null): boolean | null {
  if (uci === d.best) return true
  if (uci === d.played) return false
  if (cpAfter === null) return null
  const mine = -cpAfter
  return mine >= d.bestCp - 60 || (d.bestCp >= 900 && mine >= 900)
}

/** Record one attempt (the first try counts; retries within the same view do not). */
export async function recordDrill(drillId: string, solved: boolean) {
  const d = await db.drills.get(drillId)
  if (!d) return
  const now = new Date().toISOString()
  const day = dayIn(now, (await getProfile()).timeZone)
  await db.drills.put({ ...d, ...scheduleDrill(d, solved, day), attempts: d.attempts + 1, lastResult: solved ? 'solved' : 'failed', lastAttemptAt: now, updatedAt: now, synced: false })
}

export const sanOf = (fen: string, uci: string) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san } catch { return uci } }
