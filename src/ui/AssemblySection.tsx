import { angleGroups, jointTotals, objectJoints } from '../geometry/assembly'
import type { Object3D } from '../model/types'
import { fmtIn } from '../model/units'
import { hasJigs, jigFor, jigText } from '../model/workshop'
import { useStore } from '../store/store'
import { JigNote } from './JigNote'

const kindOfAngle = (a: number) => (a > 180 ? 'inward corner' : Math.abs(a - 90) < 0.05 ? 'square' : a < 90 ? 'sharp' : 'open')

/** How a 3D object goes together: joint angles and which jig holds each, and the lettered seams. */
export function AssemblySection({ object }: { object: Object3D }) {
  const set = useStore((s) => s.set)
  const letters = useStore((s) => s.seamLetters)
  const picked = useStore((s) => s.pickedFace)
  const workshop = useStore((s) => s.workshop)
  const jigs = hasJigs(workshop)
  // under this a joint is hard to reach with the iron
  const tight = Math.max(60, workshop.minJoint)
  const groups = angleGroups(object)
  const tot = jointTotals(object)
  const seams = objectJoints(object).filter((j) => j.kind === 'seam')
  const sharp = objectJoints(object).filter((j) => j.b !== null && j.angle !== null && j.angle < tight)
  return (
    <section>
      <h3>Assembly</h3>
      <p className="stat">
        {object.faces.length} panels, {tot.joints} joints, {fmtIn(tot.jointLength, 4)} of corner seam{tot.rim > 0 ? `, ${fmtIn(tot.rim, 4)} of open edge` : ''}
      </p>
      <table className="angle-table">
        <thead>
          <tr>
            <th>Panels meet at</th>
            <th>Joints</th>
            {jigs && <th>Jig</th>}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.angle}>
              <td>
                {g.angle}° <span className="num">{kindOfAngle(g.angle)}</span>
              </td>
              <td>{g.count}</td>
              {jigs && <td className={jigFor(g.angle, workshop).kind === 'none' ? 'warn-text' : ''}>{jigText(jigFor(g.angle, workshop))}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">The angle inside the object between neighbouring panels. Prop panels at this angle while you tack-solder the corners.</p>
      {jigs ? (
        <JigNote object={object} />
      ) : (
        <p className="hint">
          <button className="link" onClick={() => set({ settingsAt: 'jigs' })}>
            Choose the jigs you have
          </button>{' '}
          to see which one holds each joint.
        </p>
      )}
      {sharp.length > 0 && (
        <div className="warn-text">
          Some panels meet at under {tight}°. Those corners are hard to reach with the iron: tack them from outside first.
          <ul className="seam-list">
            {sharp.slice(0, 12).map((j, i) => (
              <li key={i} className={picked === j.a || picked === j.b ? 'on' : ''}>
                <button className="link" onClick={() => set({ pickedFace: j.a, show3d: true })} title="Show it on the 3D view">
                  {object.faces[j.a].name} ↔ {object.faces[j.b!].name}
                </button>
                <span className="num">{j.angle}°</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {seams.length > 0 && (
        <>
          <label className="row">
            <input type="checkbox" checked={letters} onChange={(e) => set({ seamLetters: e.target.checked })} />
            <span>Letter the edges that solder together ({seams.length} {seams.length === 1 ? 'pair' : 'pairs'})</span>
          </label>
          <p className="hint">These edges are apart in the flat layout. Each letter appears twice; join the two edges with the same letter. Letters print on the pattern.</p>
          <ul className="seam-list">
            {seams.map((j) => (
              <li key={j.label} className={picked === j.a || picked === j.b ? 'on' : ''}>
                <button className="link" onClick={() => set({ pickedFace: j.a, show3d: true })}>
                  <span className="seam-chip">{j.label}</span>
                  {object.faces[j.a].name} ↔ {object.faces[j.b!].name}
                </button>
                <span className="num">
                  {fmtIn(j.length, 16)} · {j.angle}°
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
