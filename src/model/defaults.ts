import type { CheckSettings, GlassSheet, LayoutSettings, Project, SeamSettings, StructureLimits } from './types'

export const uid = (prefix = '') => prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export const defaultSeams = (): SeamSettings => ({ method: 'foil', foilGap: 1 / 32, cameHeart: 1 / 16, borderInset: 1 / 16 })
export const defaultLayout = (): LayoutSettings => ({ cuttingRoom: 1 / 8, edgeTrim: 1 / 16, minScrap: 1.5, allowRotation: true })
export const defaultChecks = (): CheckSettings => ({ minArea: 0.5, minWidth: 3 / 8, maxCurveDepth: 0.6, hingeLength: 12 })
/** Cautious starting points, not a standard: the user is told so and can change them. */
export const defaultStructure = (): StructureLimits => ({ maxSide: 36, maxWeight: 25 })

export function newProject(name = 'Untitled panel', width = 12, height = 16): Project {
  const now = Date.now()
  return {
    id: uid('prj_'),
    name,
    width,
    height,
    lines: [],
    assignments: [],
    seams: defaultSeams(),
    layout: defaultLayout(),
    checks: defaultChecks(),
    createdAt: now,
    updatedAt: now,
  }
}

/** A starter library so the app is useful immediately; the user can edit or delete these. */
export function starterLibrary(): GlassSheet[] {
  const s = (id: string, name: string, color: string, type: GlassSheet['type'], grain: GlassSheet['grain'], quantity = 2): GlassSheet => ({
    id,
    name,
    color,
    type,
    width: 4,
    height: 6,
    quantity,
    grain,
  })
  return [
    s('g_clear', 'Clear Seedy', '#e8f1f2', 'textured', 'none', 3),
    s('g_ruby', 'Ruby Red', '#b3122e', 'cathedral', 'none'),
    s('g_amber', 'Amber', '#e09422', 'cathedral', 'none'),
    s('g_sun', 'Sunflower Yellow', '#f4c430', 'opalescent', 'none'),
    s('g_leaf', 'Leaf Green Streaky', '#3f8f3a', 'streaky', 'vertical'),
    s('g_moss', 'Moss Green', '#5b7d2c', 'opalescent', 'none', 1),
    s('g_sky', 'Sky Blue Wispy', '#7fb8e6', 'wispy', 'horizontal', 3),
    s('g_cobalt', 'Cobalt Blue', '#1d3fa8', 'cathedral', 'none'),
    s('g_violet', 'Violet', '#6a3d9a', 'cathedral', 'none', 1),
    s('g_white', 'White Opal', '#f5f2ea', 'opalescent', 'none', 2),
    s('g_pink', 'Pink Iridescent', '#e7a1c0', 'iridescent', 'none', 2),
    s('g_brown', 'Walnut Streaky', '#6b4226', 'streaky', 'horizontal', 1),
  ]
}
