/** Lets a page ask the coach something ("explain this move"): the coach opens and asks once the analysis is ready. */
import { useSyncExternalStore } from 'react'

export interface CoachRequest { gameId: string; ply: number | null; question: string }

let current: CoachRequest | null = null
const listeners = new Set<() => void>()
const set = (r: CoachRequest | null) => { current = r; listeners.forEach((l) => l()) }

export const reviewWithCoach = (gameId: string) => set({ gameId, ply: null, question: 'Review this game with me: the turning points, why those moves were wrong, and the one habit to work on.' })
export const explainWithCoach = (gameId: string, ply: number, move: string) => set({ gameId, ply, question: `Why was ${move} a mistake, and what should I have seen?` })
export const doneCoachRequest = () => set(null)
export const useCoachRequest = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => current)

/** Whether the coach drawer is open (the button lives in the top bar, the drawer in the shell). */
let opened = false
const openListeners = new Set<() => void>()
export const setCoachOpen = (v: boolean) => { opened = v; openListeners.forEach((l) => l()) }
export const useCoachOpen = () => useSyncExternalStore((l) => { openListeners.add(l); return () => openListeners.delete(l) }, () => opened)
