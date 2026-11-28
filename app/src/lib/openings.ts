/** Opening names for the first moves of a game (common lines only; longest match wins). Names are standard chess terms. */
const LINES: [string, string][] = [
  ['King\'s Pawn Opening', 'e4'], ['King\'s Pawn Game', 'e4 e5'], ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4'], ['Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
  ['Two Knights Defense', 'e4 e5 Nf3 Nc6 Bc4 Nf6'], ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'], ['Scotch Game', 'e4 e5 Nf3 Nc6 d4'], ['Four Knights Game', 'e4 e5 Nf3 Nc6 Nc3 Nf6'],
  ['Petrov\'s Defense', 'e4 e5 Nf3 Nf6'], ['Philidor Defense', 'e4 e5 Nf3 d6'], ['King\'s Gambit', 'e4 e5 f4'], ['Vienna Game', 'e4 e5 Nc3'], ['Center Game', 'e4 e5 d4 exd4'],
  ['Bishop\'s Opening', 'e4 e5 Bc4'], ['Sicilian Defense', 'e4 c5'], ['Sicilian Defense, Alapin', 'e4 c5 c3'], ['Sicilian Defense, Closed', 'e4 c5 Nc3'],
  ['Sicilian Defense, Open', 'e4 c5 Nf3 d6 d4'], ['Sicilian Defense, Open', 'e4 c5 Nf3 Nc6 d4'], ['Sicilian Defense, Open', 'e4 c5 Nf3 e6 d4'],
  ['French Defense', 'e4 e6'], ['French Defense, Advance', 'e4 e6 d4 d5 e5'], ['French Defense, Exchange', 'e4 e6 d4 d5 exd5'], ['Caro-Kann Defense', 'e4 c6'],
  ['Caro-Kann Defense, Advance', 'e4 c6 d4 d5 e5'], ['Scandinavian Defense', 'e4 d5'], ['Pirc Defense', 'e4 d6 d4 Nf6 Nc3 g6'], ['Modern Defense', 'e4 g6'],
  ['Alekhine\'s Defense', 'e4 Nf6'], ['Owen\'s Defense', 'e4 b6'], ['Nimzowitsch Defense', 'e4 Nc6'],
  ['Queen\'s Pawn Opening', 'd4'], ['Queen\'s Pawn Game', 'd4 d5'], ['Queen\'s Gambit', 'd4 d5 c4'], ['Queen\'s Gambit Declined', 'd4 d5 c4 e6'],
  ['Queen\'s Gambit Accepted', 'd4 d5 c4 dxc4'], ['Slav Defense', 'd4 d5 c4 c6'], ['London System', 'd4 d5 Bf4'], ['London System', 'd4 Nf6 Bf4'],
  ['London System', 'd4 d5 Nf3 Nf6 Bf4'], ['Indian Defense', 'd4 Nf6'], ['King\'s Indian Defense', 'd4 Nf6 c4 g6'], ['Nimzo-Indian Defense', 'd4 Nf6 c4 e6 Nc3 Bb4'],
  ['Dutch Defense', 'd4 f5'], ['Englund Gambit', 'd4 e5'], ['English Opening', 'c4'], ['Réti Opening', 'Nf3'], ['Bird\'s Opening', 'f4'],
]
const PARSED = LINES.map(([name, moves]) => ({ name, moves: moves.split(' ') }))

/** The opening and how many plies of the game are known theory ("book"). */
export function openingOf(sans: string[]): { name: string; plies: number } | null {
  let best: { name: string; plies: number } | null = null
  for (const l of PARSED) if (l.moves.length <= sans.length && l.moves.every((m, i) => m === sans[i]) && (!best || l.moves.length > best.plies)) best = { name: l.name, plies: l.moves.length }
  return best
}
