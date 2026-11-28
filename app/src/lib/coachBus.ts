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
// reopened after a reload only on wide screens, where it docks beside the page instead of covering it
let opened = (() => { try { return localStorage.getItem('coach.open') === '1' && window.innerWidth >= 1280 } catch { return false } })()
const openListeners = new Set<() => void>()
export const setCoachOpen = (v: boolean) => { opened = v; try { localStorage.setItem("coach.open", v ? "1" : "0") } catch { /* per-tab only */ } openListeners.forEach((l) => l()) }
export const useCoachOpen = () => useSyncExternalStore((l) => { openListeners.add(l); return () => openListeners.delete(l) }, () => opened)

/** The mistake selected in the game review on screen, so the coach can offer "why was it a mistake?". */
export interface ReviewFocus { gameId: string; ply: number; label: string }
let focus: ReviewFocus | null = null
const focusListeners = new Set<() => void>()
export const setReviewFocus = (f: ReviewFocus | null) => { if (f?.gameId === focus?.gameId && f?.ply === focus?.ply) return; focus = f; focusListeners.forEach((l) => l()) }
export const useReviewFocus = () => useSyncExternalStore((l) => { focusListeners.add(l); return () => focusListeners.delete(l) }, () => focus)

/** A move mentioned by the coach was clicked: the review on screen jumps there. */
const jumpListeners = new Set<(gameId: string, ply: number) => void>()
export const jumpTo = (gameId: string, ply: number) => jumpListeners.forEach((l) => l(gameId, ply))
export const onJump = (l: (gameId: string, ply: number) => void) => { jumpListeners.add(l); return () => { jumpListeners.delete(l) } }
