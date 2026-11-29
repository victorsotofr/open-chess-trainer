// Two tabs on one device share one durable session record (docs/state-machines.md, R1). Synthetic exercises only.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
import { createActor, waitFor } from 'xstate'
import { db, loadSession, startRun } from './store'
import { runWithStore } from './runStore'
import type { Exercise } from '../lib/types'

const mk = (n: number): Exercise => ({
  id: `t:${n}`, chapter: 1, section: 'S', mode: 'test', hint: null, fen: '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1',
  solution: ['Ra8#'], solution_uci: ['a1a8'], solution_text: '', initialFen: null, setup: null, judging: 'engine' as const, flags: [],
  plies: [{ ref_score: '#1', moves: { a1a8: { v: 'solution', score: '#1' } } }],
})
const exercises = new Map([1, 2, 3, 7, 8].map((i) => [`t:${i}`, mk(i)]))
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(async () => { db.close(); await Dexie.delete('open-chess-trainer'); await db.open() })

describe('run + store: a stale run never writes into its replacement', () => {
  it('tab A keeps solving after tab B started a new run: B\'s record is untouched, A\'s attempt is tagged with A\'s run', async () => {
    const a = await startRun({ kind: 'chapter', queue: ['t:1', 't:2', 't:3'], chapter: 1, contentVersion: 'v' })
    const tabA = createActor(runWithStore, { input: { record: a, exercises } }).start()
    const b = await startRun({ kind: 'review', queue: ['t:7', 't:8'], chapter: null, contentVersion: 'v' }) // tab B

    tabA.getSnapshot().children.puzzle!.send({ type: 'MOVE', uci: 'a1a8' })
    await waitFor(tabA, (s) => s.matches('between'))
    tabA.send({ type: 'NEXT' })
    await settle()

    const s = await loadSession()
    expect(s!.runId).toBe(b.runId)
    expect(s!.index).toBe(0)
    expect(s!.puzzle).toBeNull()
    const [ev] = await db.events.toArray()
    expect(ev.runId).toBe(a.runId)
    expect(ev.runKind).toBe('chapter')
    tabA.stop()
  })

  it('a completed stale run does not delete the current run', async () => {
    const a = await startRun({ kind: 'single', queue: ['t:1'], chapter: null, contentVersion: 'v' })
    const tabA = createActor(runWithStore, { input: { record: a, exercises } }).start()
    const b = await startRun({ kind: 'review', queue: ['t:7'], chapter: null, contentVersion: 'v' })
    tabA.getSnapshot().children.puzzle!.send({ type: 'MOVE', uci: 'a1a8' })
    await waitFor(tabA, (s) => s.matches('between'))
    tabA.send({ type: 'NEXT' })
    expect(tabA.getSnapshot().value).toBe('complete')
    await settle()
    expect((await loadSession())!.runId).toBe(b.runId)
    tabA.stop()
  })

  it('the owning run still persists, advances and finishes normally', async () => {
    const a = await startRun({ kind: 'chapter', queue: ['t:1', 't:2'], chapter: 1, contentVersion: 'v' })
    const tab = createActor(runWithStore, { input: { record: a, exercises } }).start()
    tab.getSnapshot().children.puzzle!.send({ type: 'MOVE', uci: 'a1a8' })
    await waitFor(tab, (s) => s.matches('between'))
    await settle()
    expect((await loadSession())!.puzzle!.saved).toBe(true)
    tab.send({ type: 'NEXT' })
    await settle()
    expect((await loadSession())!.index).toBe(1)
    tab.getSnapshot().children.puzzle!.send({ type: 'MOVE', uci: 'a1a8' })
    await waitFor(tab, (s) => s.matches('between'))
    tab.send({ type: 'NEXT' })
    await settle()
    expect(await loadSession()).toBeNull()
    tab.stop()
  })
})
