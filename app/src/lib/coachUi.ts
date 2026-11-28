/** When the coach panel can show, and when it sits beside the page. */
import { useRouterState } from '@tanstack/react-router'
import { activeGame, useLive } from '../core/store'
import { useCoachOpen } from './coachBus'
import { useAi } from './useAi'

/** The coach is unavailable while you solve or play, so it can never act as a free hint. */
export function useCoachHidden() {
  const path = useRouterState({ select: (s) => s.location.pathname })
  const playing = useLive(async () => !!(await activeGame()), [], false)
  return path === '/session' || path === '/rush' || path === '/drills' || (path === '/play' && playing)
}

/** True when the panel is on screen: the shell narrows the page beside it on wide screens. */
export function useCoachDocked() {
  const hidden = useCoachHidden()
  const open = useCoachOpen()
  const ai = useAi()
  return open && !hidden && !!ai?.enabled
}

