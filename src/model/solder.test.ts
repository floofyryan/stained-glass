import { describe, expect, it } from 'vitest'
import { newProject } from './defaults'
import { exportProject, parseImport } from './fileFormat'
import { beadColors, SOLDER_FINISHES } from './solder'

const back = (solder: unknown) => {
  const r = parseImport(JSON.stringify(exportProject({ ...newProject(), solder: solder as string }, [])))
  if (r.kind !== 'project') throw new Error()
  return r.project
}
const light = (hex: string) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5), 16)

describe('solder colour', () => {
  it('is saved with the project, and only a real colour is read back', () => {
    expect(back('#a8613a').solder).toBe('#a8613a')
    expect('solder' in back(undefined)).toBe(false)
    expect('solder' in back('url(http://evil)')).toBe(false)
  })

  it('shades every finish from a dark edge to a light top, darker with light behind it', () => {
    for (const { color } of SOLDER_FINISHES) {
      const b = beadColors(color)
      expect(light(b.edge)).toBeLessThan(light(b.body))
      expect(light(b.body)).toBeLessThan(light(b.sheen))
      expect(light(beadColors(color, true).body)).toBeLessThan(light(b.body))
    }
  })
})
