/** Is the AI coach available? Everything else works without it, so AI buttons only show when it is. One request per sign-in state. */
import { useEffect, useState } from 'react'
import { useApp } from '../app/data'

export interface AiStatus { enabled: boolean; model?: string; provider?: string; note?: string }

const cache = new Map<string, Promise<AiStatus>>()
const load = (auth: string) => {
  if (!cache.has(auth)) cache.set(auth, fetch('/api/coach', { credentials: 'include' })
    .then(async (r): Promise<AiStatus> => (r.ok ? r.json() : { enabled: false, note: r.status === 401 ? 'Sign in to use the AI coach.' : 'The AI coach is not available for this account.' }))
    .catch((): AiStatus => ({ enabled: false, note: 'No server: the AI coach needs a connection.' })))
  return cache.get(auth)!
}

export function useAi(): AiStatus | null {
  const { auth } = useApp()
  const [status, setStatus] = useState<AiStatus | null>(null)
  useEffect(() => {
    let alive = true
    if (auth !== 'checking') void load(auth).then((s) => { if (alive) setStatus(s) })
    return () => { alive = false }
  }, [auth])
  return status
}
