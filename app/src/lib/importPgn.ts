/**
 * Games exported from chess.com (PGN) as GameRecords. Imported games feed review, mistake themes and
 * stats, but never the estimated rating against this app's computer. Re-importing changes nothing.
 */
import { Chess } from 'chess.js'
import { START_FEN, type GameRecord } from '@shared/game'

type Headers = Record<string, string>
export interface Imported { games: GameRecord[]; username: string; skipped: number }

const split = (text: string) => text.replace(/\r\n?/g, '\n').split(/\n(?=\[Event )/).filter((g) => g.includes('[Event '))
const headersOf = (pgn: string): Headers => Object.fromEntries([...pgn.matchAll(/^\[(\w+) "(.*)"\]/gm)].map((m) => [m[1], m[2]]))

/** The player who appears in the most games; null when that does not single someone out. */
export function guessUsername(text: string): string | null {
  const count = new Map<string, number>()
  split(text).map(headersOf).forEach((h) => new Set([h.White, h.Black]).forEach((n) => n && count.set(n, (count.get(n) ?? 0) + 1)))
  const [first, second] = [...count].sort((a, b) => b[1] - a[1])
  return first && (!second || first[1] > second[1]) ? first[0] : null
}

/** chess.com writes the ending in the account's language: English and French are recognised. */
function reason(termination: string): string {
  const t = termination.toLowerCase()
  if (/draw|nulle/.test(t)) return 'draw'
  if (/checkmate|échec et mat/.test(t)) return 'checkmate'
  if (/abandoned|partie abandonnée/.test(t)) return 'abandoned'
  if (/resign|par abandon/.test(t)) return 'resignation'
  if (/on time|au temps/.test(t)) return 'time'
  return 'game over'
}

/** chess.com writes early hours with one digit ("9:27:34 GMT+0000"); bot games have no end time. */
const instant = (date?: string, time?: string) => {
  const [h = '0', m = '00', s = '00'] = /(\d{1,2}):(\d{2}):(\d{2})/.exec(time ?? '')?.slice(1) ?? []
  const d = new Date(`${(date ?? '').replace(/\./g, '-')}T${h.padStart(2, '0')}:${m}:${s}Z`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function importPgn(text: string, username: string): Imported {
  const me = username.trim().toLowerCase()
  const games: GameRecord[] = []
  let skipped = 0
  for (const pgn of split(text)) {
    const h = headersOf(pgn)
    const color = h.White?.toLowerCase() === me ? 'white' as const : h.Black?.toLowerCase() === me ? 'black' as const : null
    const winner = h.Result === '1-0' ? 'white' as const : h.Result === '0-1' ? 'black' as const : h.Result === '1/2-1/2' ? null : undefined
    const ended = instant(h.EndDate ?? h.Date, h.EndTime)
    // other variants and custom starting positions are not comparable
    if (!color || winner === undefined || !ended || h.SetUp || (h.Variant && h.Variant !== 'Standard')) { skipped++; continue }
    const moves: string[] = []
    try {
      const c = new Chess()
      c.loadPgn(pgn)
      for (const m of c.history({ verbose: true })) moves.push(m.from + m.to + (m.promotion ?? ''))
    } catch { skipped++; continue }
    if (!moves.length) { skipped++; continue }
    const [base, inc] = (h.TimeControl ?? '').split('+').map(Number)
    const opp = color === 'white' ? { name: h.Black, rating: Number(h.BlackElo) || null } : { name: h.White, rating: Number(h.WhiteElo) || null }
    games.push({
      gameId: `chesscom-${ended.replace(/\D/g, '').slice(0, 14)}-${h.White}-${h.Black}`.slice(0, 100), schemaVersion: 2, status: 'finished',
      color, level: 0, initialFen: START_FEN, timeControl: base ? { baseMs: base * 1000, incMs: (inc || 0) * 1000 } : null, clocks: null,
      moves, result: { winner, reason: reason(h.Termination ?? '') }, startedAt: ended, updatedAt: ended, endedAt: ended,
      source: 'chess.com', opponent: opp, myRating: Number(color === 'white' ? h.WhiteElo : h.BlackElo) || null,
    })
  }
  return { games, username, skipped }
}

export type Speed = 'bullet' | 'blitz' | 'rapid' | 'other'
export const speedOf = (g: GameRecord): Speed => {
  const t = g.timeControl ? g.timeControl.baseMs / 1000 + (40 * g.timeControl.incMs) / 1000 : 0
  return !t ? 'other' : t < 180 ? 'bullet' : t < 600 ? 'blitz' : 'rapid'
}
export const isBot = (g: GameRecord) => /-bot$/i.test(g.opponent?.name ?? '')

export interface SpeedStats { speed: Speed; rating: number; at: string; games: number; w: number; d: number; l: number; asWhite: string; asBlack: string; endings: Record<string, number> }

/** Your chess.com results by time control, from the imported games. Bot games are left out. */
export function chesscomStats(games: GameRecord[]): SpeedStats[] {
  const list = games.filter((g) => g.source === 'chess.com' && g.status === 'finished' && !isBot(g)).sort((a, b) => (a.endedAt! < b.endedAt! ? -1 : 1))
  return (['rapid', 'blitz', 'bullet'] as const).flatMap((speed) => {
    const of = list.filter((g) => speedOf(g) === speed)
    const rated = of.filter((g) => g.myRating)
    if (!rated.length) return []
    const record = (xs: GameRecord[]) => ({ w: xs.filter((g) => g.result!.winner === g.color).length, d: xs.filter((g) => g.result!.winner === null).length,
      l: xs.filter((g) => g.result!.winner !== null && g.result!.winner !== g.color).length })
    const text = (r: { w: number; d: number; l: number }) => `${r.w}W ${r.d}D ${r.l}L`
    const endings: Record<string, number> = {}
    of.filter((g) => g.result!.winner !== null && g.result!.winner !== g.color).forEach((g) => { endings[g.result!.reason] = (endings[g.result!.reason] ?? 0) + 1 })
    const last = rated[rated.length - 1]
    return [{ speed, rating: last.myRating!, at: last.endedAt!, games: of.length, ...record(of),
      asWhite: text(record(of.filter((g) => g.color === 'white'))), asBlack: text(record(of.filter((g) => g.color === 'black'))), endings }]
  })
}
