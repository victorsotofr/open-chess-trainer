/**
 * The learning run wired to durable storage (used by views/Session.tsx; tested in runStore.test.ts).
 * Every write carries the run's id, so a stale run (another tab, a late callback) writes nothing
 * into the run that replaced it, and every attempt is tagged with the run that produced it.
 */
import { fromPromise } from 'xstate'
import { runMachine } from '../machines/run'
import { puzzleSession } from '../machines/puzzleSession'
import { advanceRun, commitAttempt, endRun, savePuzzleRecord } from './store'

export const runWithStore = runMachine.provide({
  actions: { advance: (_, p) => { void advanceRun(p.index, p.runId) }, finish: (_, p) => { void endRun(p.runId) } },
  actors: {
    puzzleSession: puzzleSession.provide({
      actions: { persist: (_, p) => { if (p.run) void savePuzzleRecord(p.record, p.run.runId) } },
      actors: { saveAttempt: fromPromise(async ({ input }) => commitAttempt(input.record, { solverMoves: input.solverMoves, mode: input.mode, run: input.run ?? undefined })) },
    }),
  },
})
