/**
 * What kind of mistake was it, and which course chapter trains it? A label is given only when the engine
 * facts and the board prove it; otherwise null. Some themes have no chapter yet (chapter: null).
 */
import { Chess, type Move, type Square } from 'chess.js'
import type { MistakeFacts } from './explain'

export const THEMES = {
  hanging: { chapter: 1, name: 'hanging pieces' },
  counting: { chapter: null, name: 'counting attackers and defenders' },
  threat: { chapter: 1, name: 'answering a threat' },
  mate1: { chapter: 2, name: 'mate in one' },
  fork: { chapter: 3, name: 'forks' },
  discovered: { chapter: 6, name: 'discovered and double checks' },
  allowedMate: { chapter: null, name: 'seeing mate threats' },
  mate2: { chapter: 7, name: 'mate in two' },
} as const satisfies Record<string, { chapter: number | null; name: string }>

export type ThemeId = keyof typeof THEMES
export interface Motif { theme: ThemeId; side: 'missed' | 'allowed' }

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }
const parse = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })

/** Best material the side to move can win by capturing on `square` (static exchange, legal moves only). */
function exchange(g: Chess, square: string): number {
  const captures = g.moves({ verbose: true }).filter((m) => m.to === square && m.captured)
  if (!captures.length) return 0
  const m = captures.sort((a, b) => VALUE[a.piece] - VALUE[b.piece])[0]
  g.move(m)
  const gain = VALUE[m.captured!] - exchange(g, square)
  g.undo()
  return Math.max(0, gain)
}

/** Net material a specific capture wins, after the best recaptures. */
export function captureGain(fen: string, m: Move): number {
  if (!m.captured) return 0
  const g = new Chess(fen)
  g.move(m)
  return VALUE[m.captured] - exchange(g, m.to)
}

/** `g` is the position right after `m`: does the moved piece attack two targets that cannot both be saved? */
function isFork(g: Chess, m: Move): boolean {
  const them = g.turn()
  if (exchange(g, m.to) > 0) return false // the forking piece can simply be taken
  const targets = g.board().flat().filter((p) => p && p.color === them && g.attackers(p.square, m.color).includes(m.to as Square))
    .filter((p) => p!.type === 'k' || VALUE[p!.type] > VALUE[m.piece] || (VALUE[p!.type] >= 3 && g.attackers(p!.square, them).length === 0))
  return targets.length >= 2
}

/** `g` is the position right after `m`: a double check, or a check from a piece that did not move. */
function isDiscoveredCheck(g: Chess, m: Move): boolean {
  if (!g.inCheck()) return false
  const king = g.board().flat().find((p) => p && p.type === 'k' && p.color === g.turn())!
  const checkers = g.attackers(king.square, m.color)
  const castled = m.flags.includes('k') || m.flags.includes('q')
  return checkers.length > 1 || (!castled && checkers[0] !== m.to)
}

export function motifOf(f: MistakeFacts): Motif | null {
  if (f.mateBefore === 1) return { theme: 'mate1', side: 'missed' }
  if (f.mateBefore === 2) return { theme: 'mate2', side: 'missed' }
  if (f.mateAfter !== null && f.mateAfter < 0) return { theme: 'allowedMate', side: 'allowed' }
  if (f.mateBefore !== null && f.mateBefore > 0) return null // longer mates: no matching chapter

  const before = new Chess(f.fenBefore)
  const after = new Chess(f.fenBefore)
  const played = after.move(parse(f.played))
  const fenAfter = after.fen()
  const best = f.best ? new Chess(f.fenBefore).move(parse(f.best)) : null

  if (f.reply) {
    const g = new Chess(fenAfter)
    const reply = g.move(parse(f.reply))
    // what you lose on their capture, minus what your own move had just taken
    const loss = captureGain(fenAfter, reply) - (played.captured ? VALUE[played.captured] : 0)
    if (reply.captured && loss >= 1) {
      if (reply.to !== played.to && wasThreatened(before, reply.to)) return { theme: 'threat', side: 'allowed' }
      const defended = new Chess(fenAfter).attackers(reply.to as Square, played.color).length > 0
      return { theme: defended ? 'counting' : 'hanging', side: 'allowed' }
    }
    if (isDiscoveredCheck(g, reply)) return { theme: 'discovered', side: 'allowed' }
    if (isFork(g, reply)) return { theme: 'fork', side: 'allowed' }
  }

  if (best) {
    const g = new Chess(f.fenBefore)
    g.move(parse(f.best!))
    const gain = captureGain(f.fenBefore, best)
    if (gain >= 2 && gain > captureGain(f.fenBefore, played)) {
      const defended = before.attackers(best.to as Square, best.color === 'w' ? 'b' : 'w').length > 0
      return { theme: defended ? 'counting' : 'hanging', side: 'missed' }
    }
    if (isDiscoveredCheck(g, best)) return { theme: 'discovered', side: 'missed' }
    if (isFork(g, best)) return { theme: 'fork', side: 'missed' }
  }
  return null
}

/** Before your move, could the opponent already have won material on this square? */
function wasThreatened(before: Chess, square: string): boolean {
  const parts = before.fen().split(' ')
  parts[1] = parts[1] === 'w' ? 'b' : 'w'
  parts[3] = '-'
  try { return exchange(new Chess(parts.join(' ')), square) >= 1 } catch { return false } // you were in check
}
