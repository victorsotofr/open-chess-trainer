/** Network side of sync. Any network failure surfaces as OfflineError (the machine backs off). */
import type { Table } from 'dexie'
import { db, getMeta, getProfile, loadSession, mergeDrills, mergeGames, setMeta } from './store'
import type { DrillRecord } from '@shared/drills'
import type { GameRecord } from '@shared/game'
import { OfflineError } from '../machines/sync'
import type { AttemptEvent } from '@shared/progress'
import type { SessionRecord } from '@shared/session'

/** `signal`: a stopped sync (sign-out, DISABLE) aborts its requests and runs no further step. */
async function api(path: string, init?: RequestInit, signal?: AbortSignal): Promise<Response> {
  signal?.throwIfAborted()
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError('offline')
  let r: Response
  try {
    r = await fetch(path, { credentials: 'include', headers: { 'content-type': 'application/json' }, ...init, signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new OfflineError('network unreachable')
  }
  if (r.status === 502 || r.status === 503 || r.status === 504) throw new OfflineError(`server unavailable (${r.status})`)
  if (!r.ok) throw new Error(`${init?.method ?? 'GET'} ${path} → HTTP ${r.status}`)
  return r
}

/**
 * An ack covers the version that was pushed, not whatever is stored now: a record changed while
 * its push was in flight (a game that ended, a drill just reviewed) keeps synced=false and goes
 * out on the next flush. Without this check the newer version was marked synced and never sent.
 */
async function markSynced<T extends { updatedAt: string; synced?: boolean }>(table: Table<T, string>, acked: string[], pushed: Map<string, string>) {
  await db.transaction('rw', table, async () => {
    for (const id of acked) {
      const cur = await table.get(id)
      if (cur && cur.updatedAt === pushed.get(id)) await table.put({ ...cur, synced: true })
    }
  })
}

export function deviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows PC'
  return 'this device'
}

export async function flush(signal?: AbortSignal): Promise<{ pushed: number; pulled: number }> {
  const step = () => signal?.throwIfAborted()
  // 1. push the outbox; delete only what the server acknowledged
  const out = await db.outbox.toArray()
  let pushed = 0
  for (let i = 0; i < out.length; i += 500) {
    const chunk = out.slice(i, i + 500)
    const r = await api('/api/events', { method: 'POST', body: JSON.stringify({ events: chunk.map((o) => o.event) }) }, signal)
    const { acked } = (await r.json()) as { acked: string[] }
    step(); await db.outbox.bulkDelete(acked)
    pushed += acked.length
  }
  // 2. pull only what is new since the last cursor (idempotent merge by attemptId) + shared profile
  let cursor = await getMeta<number>('eventsCursor', 0)
  let prog: { events: AttemptEvent[]; cursor: number; more: boolean; profile: { timeZone?: string; dailyGoal?: number } | null }
  let pulled = 0
  do {
    prog = (await (await api(`/api/progress?since=${cursor}`, undefined, signal)).json())
    step(); await db.events.bulkPut(prog.events)
    pulled += prog.events.length
    cursor = prog.cursor
    step(); await setMeta('eventsCursor', cursor)
  } while (prog.more)
  if (prog.profile) {
    const p = await getProfile()
    const patch = { ...(prog.profile.timeZone ? { timeZone: prog.profile.timeZone } : {}), ...(prog.profile.dailyGoal ? { dailyGoal: prog.profile.dailyGoal } : {}) }
    if (Object.entries(patch).some(([k, v]) => p[k as keyof typeof p] !== v)) await db.settings.put({ ...p, ...patch })
  }
  // 3. checkpoint this device's active session (only synced checkpoints are resumable elsewhere)
  const p = await getProfile()
  const s = await loadSession()
  await api(`/api/sessions/${encodeURIComponent(p.deviceId)}`, { method: 'PUT', body: JSON.stringify({ device: deviceLabel(), record: s && s.index < s.queue.length ? s : null }) }, signal)
  // 4. games vs computer: push unsynced, pull new (newest updatedAt wins)
  const unsynced = (await db.gamesV2.toArray()).filter((g) => !g.synced && g.moves.length > 0)
  for (let i = 0; i < unsynced.length; i += 100) {
    const chunk = unsynced.slice(i, i + 100).map(({ synced: _s, ...g }) => g)
    const r = await api('/api/games', { method: 'POST', body: JSON.stringify({ games: chunk }) }, signal)
    const { acked } = (await r.json()) as { acked: string[] }
    step(); await markSynced(db.gamesV2, acked, new Map(chunk.map((g) => [g.gameId, g.updatedAt])))
  }
  let gc = await getMeta<string>('gamesCursor', '')
  let gp: { games: GameRecord[]; cursor: string; more: boolean }
  do {
    gp = (await (await api(`/api/games?since=${encodeURIComponent(gc)}`, undefined, signal)).json())
    step(); await mergeGames(gp.games)
    gc = gp.cursor
    step(); await setMeta('gamesCursor', gc)
  } while (gp.more)
  // 5. drills: same rule as games
  const drills = (await db.drills.toArray()).filter((d) => !d.synced)
  for (let i = 0; i < drills.length; i += 200) {
    const chunk = drills.slice(i, i + 200).map(({ synced: _s, ...d }) => d)
    const r = await api('/api/drills', { method: 'POST', body: JSON.stringify({ drills: chunk }) }, signal)
    const { acked } = (await r.json()) as { acked: string[] }
    step(); await markSynced(db.drills, acked, new Map(chunk.map((d) => [d.drillId, d.updatedAt])))
  }
  let dc = await getMeta<string>('drillsCursor', '')
  let dp: { drills: DrillRecord[]; cursor: string; more: boolean }
  do {
    dp = (await (await api(`/api/drills?since=${encodeURIComponent(dc)}`, undefined, signal)).json())
    step(); await mergeDrills(dp.drills)
    dc = dp.cursor
    step(); await setMeta('drillsCursor', dc)
  } while (dp.more)
  return { pushed: pushed + unsynced.length + drills.length, pulled }
}

export interface RemoteSession { deviceId: string; device: string | null; updatedAt: string; record: SessionRecord }

export async function otherDeviceSessions(): Promise<RemoteSession[]> {
  const p = await getProfile()
  const r = await api('/api/sessions')
  const { sessions } = (await r.json()) as { sessions: RemoteSession[] }
  return sessions.filter((s) => s.deviceId !== p.deviceId && s.record && s.record.index < s.record.queue.length)
}

/** Adopt another device's last synced checkpoint as this device's session. */
export async function adoptSession(remote: RemoteSession) {
  const p = await getProfile()
  await db.sessions.put({ ...remote.record, id: 'learn', deviceId: p.deviceId, updatedAt: new Date().toISOString() })
}
