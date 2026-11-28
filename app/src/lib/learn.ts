/** Which moments of a game to replay, and where you are in that review. */
import { useState } from 'react'
import type { Mistake } from './mistakes'
import type { Motif } from './motifs'

export type Issue = Mistake & { why: string; motif: Motif | null }
type Result = 'found' | 'missed'

/** The moments worth replaying: the costliest five, in game order. */
export const momentsOf = (issues: Issue[]) => [...issues].sort((a, b) => b.drop - a.drop).slice(0, 5).sort((a, b) => a.i - b.i)

export function useLearn(issues: Issue[]) {
  const moments = momentsOf(issues)
  const [step, setStep] = useState(0) // moments.length = finished
  const [results, setResults] = useState<Record<number, Result>>({})
  return { moments, step, setStep, results, setResults }
}

