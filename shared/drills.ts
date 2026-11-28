/**
 * A mistake from one of your games, kept as a position to solve again ("find the better move"),
 * on the same spaced schedule as missed puzzles. Self-contained, so it syncs without the analysis.
 */
import { addDays, INTERVALS } from './progress'

export interface DrillRecord {
  schemaVersion: 1
  drillId: string // `${gameId}:${ply}`
  gameId: string
  ply: number
  fen: string // before your move
  played: string // uci
  best: string // engine's move (uci)
  bestCp: number // engine evaluation with the best move, from your side (mate = ±1000)
  drop: number // what your move cost, in centipawns
  theme: string | null // proven theme id (lib/motifs), if any
  source: string | null // 'chess.com' for imported games
  box: number // 1..5 in review, 0 = mastered
  due: string | null // local day
  attempts: number
  lastResult: 'solved' | 'failed' | null
  lastAttemptAt: string | null
  createdAt: string
  updatedAt: string
  status: 'active' | 'deleted'
}

/** A clean solve climbs a step only on/after the due day; a miss starts over tomorrow; past the last step it is mastered. */
export function scheduleDrill(d: Pick<DrillRecord, 'box' | 'due'>, solved: boolean, day: string): Pick<DrillRecord, 'box' | 'due'> {
  if (!solved) return { box: 1, due: addDays(day, INTERVALS[0]) }
  if (d.box === 0) return { box: 0, due: null }
  if (d.due && day < d.due) return { box: d.box, due: d.due }
  const next = d.box + 1
  return next > INTERVALS.length ? { box: 0, due: null } : { box: next, due: addDays(day, INTERVALS[next - 1]) }
}

export const isDrillDue = (d: DrillRecord, today: string) => d.status === 'active' && d.box > 0 && !!d.due && d.due <= today

export function isDrillRecord(x: unknown): x is DrillRecord {
  const d = x as Partial<DrillRecord>
  return !!d && d.schemaVersion === 1 && typeof d.drillId === 'string' && d.drillId.length <= 120 && typeof d.fen === 'string' && d.fen.length <= 100
    && typeof d.played === 'string' && typeof d.best === 'string' && typeof d.updatedAt === 'string' && typeof d.box === 'number'
}
