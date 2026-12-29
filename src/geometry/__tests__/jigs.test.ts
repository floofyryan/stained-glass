import { describe, expect, it } from 'vitest'
import { primitive } from '../../mesh/shapes'
import { edgesWithoutJig, hasJig, jigsText, readJigs } from '../jigs'

describe('jigs', () => {
  it('reads a list the way people type one', () => {
    expect(readJigs('135°, 90 and')).toBeNull()
    expect(readJigs('135°, 90, 90')).toEqual([[90, 90], [135, 135]])
    expect(readJigs('90 120; 60 - 100, 30 to 45')).toEqual([[30, 45], [60, 100], [90, 90], [120, 120]])
    expect(readJigs('')).toEqual([])
    expect(readJigs('200')).toBeNull()
    expect(readJigs(jigsText([[60, 100], [135, 135]]))).toEqual([[60, 100], [135, 135]])
  })
  it('knows which angles a jig holds', () => {
    const jigs = { list: readJigs('90, 110-130')!, slack: 1 }
    expect([90, 91, 89, 115, 131].map((a) => hasJig(jigs, a))).toEqual([true, true, true, true, true])
    expect([92, 100, 132].map((a) => hasJig(jigs, a))).toEqual([false, false, false])
    // an inward corner is held from outside; flat needs nothing
    expect(hasJig(jigs, 270)).toBe(true)
    expect(hasJig(jigs, 225)).toBe(false)
    expect(hasJig(jigs, 180)).toBe(true)
    expect(hasJig({ list: [], slack: 1 }, 90)).toBeNull()
  })
  it('finds the edges with no jig', () => {
    const cube = primitive('cube')
    expect(edgesWithoutJig(cube, { list: [[90, 90]], slack: 1 })).toEqual([])
    expect(edgesWithoutJig(cube, { list: [], slack: 1 })).toEqual([])
    const none = edgesWithoutJig(cube, { list: [[60, 60]], slack: 1 })
    expect(none.length).toBe(12)
    expect(none.every((x) => x.angle === 90)).toBe(true)
  })
})
