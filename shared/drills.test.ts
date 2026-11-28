import { describe, expect, it } from 'vitest'
import { scheduleDrill } from './drills'

describe('drill schedule', () => {
  it('climbs on the due day, waits when early, restarts on a miss, then masters', () => {
    expect(scheduleDrill({ box: 1, due: '2026-01-01' }, true, '2026-01-01')).toEqual({ box: 2, due: '2026-01-04' })
    expect(scheduleDrill({ box: 2, due: '2026-01-04' }, true, '2026-01-02')).toEqual({ box: 2, due: '2026-01-04' })
    expect(scheduleDrill({ box: 4, due: '2026-01-04' }, false, '2026-01-04')).toEqual({ box: 1, due: '2026-01-05' })
    expect(scheduleDrill({ box: 5, due: '2026-01-04' }, true, '2026-01-04')).toEqual({ box: 0, due: null })
  })
})
