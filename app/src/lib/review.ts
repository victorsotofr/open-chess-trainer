/** Facts for reviewing one game: for each mistake, the engine's better line and what the played move allows. */
import { Chess } from 'chess.js'
import type { GameRecord } from '@shared/game'
import { explainMistake } from './explain'
import { findMistakes, type PositionEval } from './mistakes'
import { motifOf, THEMES } from './motifs'

const NAMES: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
const parse = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })

export interface Frame { fen: string; san?: string; last?: [string, string] }
export interface Line { frames: Frame[]; /** net material for you in pawns; null when the line stops mid-exchange */ material: number | null }

/**
 * Play engine moves from a position, about `plies` long, never stopping in the middle of an exchange if the engine line goes on.
 * `frames[0]` is the starting position.
 */
export function playLine(fen: string, moves: string[], you: 'w' | 'b', plies = 6): Line {
  const g = new Chess(fen)
  const balance = () => g.board().flat().reduce((s, p) => s + (p ? (p.color === you ? VALUE[p.type] : -VALUE[p.type]) : 0), 0)
  const start = balance()
  const frames: Frame[] = [{ fen }]
  let capture = false
  for (let i = 0; i < moves.length && (i < plies || capture); i++) {
    try {
      const m = g.move(parse(moves[i]))
      capture = !!m.captured
      frames.push({ fen: g.fen(), san: m.san, last: [m.from, m.to] })
    } catch { break }
  }
  return { frames, material: capture && !g.isGameOver() ? null : balance() - start }
}

/** "1.e4 e5 2.Nf3" style, starting from any position. */
export function written(line: Line): string {
  return line.frames.slice(1).map((f, i) => {
    const [, turn, , , , n] = line.frames[i].fen.split(' ')
    return turn === 'w' ? `${n}.${f.san}` : i === 0 ? `${n}...${f.san}` : f.san
  }).join(' ')
}

/** The pieces in words: models misread FEN far more often than a list. */
export function pieces(fen: string) {
  const list = (c: 'w' | 'b') => new Chess(fen).board().flat().filter((p) => p?.color === c).map((p) => `${NAMES[p!.type]} ${p!.square}`).join(', ')
  return { white: list('w'), black: list('b') }
}

export interface Lesson { ply: number; move: string; better: Line; punished: Line }

/** For a mistake at ply i: the line the engine preferred, and the line your move allows (starting with your move). */
export function lessonAt(game: Pick<GameRecord, 'initialFen' | 'moves' | 'color'>, positions: (PositionEval | null)[], i: number): Lesson | null {
  const a = positions[i], b = positions[i + 1]
  if (!a || !b) return null
  const g = new Chess(game.initialFen)
  for (const u of game.moves.slice(0, i)) g.move(parse(u))
  const you = game.color === 'white' ? 'w' : 'b'
  const fen = g.fen()
  const number = fen.split(' ')[5] + (g.turn() === 'w' ? '.' : '...')
  const san = new Chess(fen).move(parse(game.moves[i])).san
  const better = playLine(fen, a.pv.length && a.pv[0] === a.best ? a.pv : [a.best], you)
  const reply = b.pv.length && b.pv[0] === b.best ? b.pv : [b.best]
  return { ply: i, move: number + san, better, punished: playLine(fen, [game.moves[i], ...reply], you) }
}

const evalText = (p: PositionEval, pov: number) => (p.mate !== null ? (pov * p.mate > 0 ? `you can mate in ${Math.abs(p.mate)}` : `you get mated in ${Math.abs(p.mate)}`) : `${pov * p.cp >= 0 ? '+' : ''}${((pov * p.cp) / 100).toFixed(1)}`)

/** What the AI is told about the game on screen: only your own game. */
export function reviewFacts(game: GameRecord, positions: (PositionEval | null)[], focus: number | null, max = 8) {
  const pov = game.color === 'white' ? 1 : -1
  const all = findMistakes(game, positions)
  const costliest = [...all].sort((a, b) => b.drop - a.drop || a.i - b.i)
  const chosen = [...costliest.filter((m) => m.i === focus), ...costliest.filter((m) => m.i !== focus)].slice(0, max).sort((a, b) => a.i - b.i)
  const g = new Chess(game.initialFen)
  for (const u of game.moves) g.move(parse(u))
  const mistakes = chosen.map((m) => {
    const lesson = lessonAt(game, positions, m.i)!
    const motif = motifOf(m.facts)
    return { move: lesson.move, kind: m.kind, evaluationBefore: evalText(positions[m.i]!, pov), evaluationAfter: evalText(positions[m.i + 1]!, pov),
      fact: explainMistake(m.facts), chapter: motif ? THEMES[motif.theme].chapter : null, positionBeforeTheMove: pieces(m.facts.fenBefore), fen: m.facts.fenBefore,
      actuallyPlayedNext: written(playLine(m.facts.fenBefore, game.moves.slice(m.i, m.i + 4), game.color === 'white' ? 'w' : 'b', 4)),
      hypotheticalEngineLineAfterYourMove: { line: written(lesson.punished), materialForYou: lesson.punished.material },
      hypotheticalBetterLine: { line: written(lesson.better), materialForYou: lesson.better.material } }
  })
  const label = (i: number | null) => mistakes[chosen.findIndex((m) => m.i === i)]?.move ?? null
  return { youPlay: game.color, ...(game.source ? { playedOn: game.source, opponentRating: game.opponent?.rating ?? null } : { level: game.level }), result: game.result?.winner === null ? 'draw' : game.result?.winner === game.color ? 'you won' : 'you lost', how: game.result?.reason,
    score: g.history().map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${s}` : s)).join(' '), evaluationMeaning: 'in pawns from your side; positive is good for you',
    mistakesFound: all.length, mistakes, focus: label(focus) }
}
