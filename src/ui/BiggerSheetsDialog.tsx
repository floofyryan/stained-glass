import { useMemo, useState } from 'react'
import { fitsEmpty, familyOf } from '../geometry/nesting'
import { addSheetSize, SHEET_SIZES } from '../model/glass'
import { sizeText } from '../model/shopping'
import { useGlassGroups } from '../store/analysis'
import { useStore } from '../store/store'
import { Swatch } from './LibraryDialog'
import { Modal } from './Modal'

/** Pick bigger sheets for the colours in this project. Glass already recorded is left as it is. */
export function BiggerSheetsDialog({ onClose }: { onClose: () => void }) {
  const library = useStore((s) => s.library)
  const layout = useStore((s) => s.project.layout)
  const { groups } = useGlassGroups()

  const rows = useMemo(() => {
    const out = []
    for (const [family, pieces] of groups) {
      const entries = library.filter((g) => familyOf(g) === family && !g.isScrap)
      const glass = library.find((g) => g.id === family) ?? entries[0] ?? library.find((g) => familyOf(g) === family)
      if (!glass) continue
      const now = [...entries].sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? glass
      const masks = new Map()
      const tooBigFor = (sizes: { width: number; height: number }[]) => pieces.filter((p) => !sizes.some((s) => fitsEmpty(p, { ...s, grain: glass.grain }, layout, masks))).length
      const current = entries.length ? entries : [glass]
      const sizes = SHEET_SIZES.filter((s) => s.width * s.height > now.width * now.height).map((s) => ({ ...s, tooBig: tooBigFor([...current, s]) }))
      const tooBig = tooBigFor(current)
      // the smallest size that holds every piece, or failing that as many as possible
      const least = Math.min(...sizes.map((s) => s.tooBig))
      const suggested = tooBig && least < tooBig ? sizes.findIndex((s) => s.tooBig === least) : -1
      out.push({ family, glass, now, pieces: pieces.length, tooBig, sizes, suggested })
    }
    return out.sort((a, b) => b.tooBig - a.tooBig || a.glass.name.localeCompare(b.glass.name))
  }, [groups, library, layout])

  const [picked, setPicked] = useState<Record<string, number>>({})
  const [have, setHave] = useState<Record<string, number>>({})
  const pickOf = (r: (typeof rows)[number]) => picked[r.family] ?? r.suggested
  const chosen = rows.filter((r) => pickOf(r) >= 0)
  const setAll = (i: number) => {
    const s = SHEET_SIZES[i]
    setPicked(Object.fromEntries(rows.map((r) => [r.family, r.sizes.findIndex((x) => x.width === s.width && x.height === s.height)])))
  }
  const apply = () => {
    useStore.getState().setLibrary((l) => chosen.reduce((lib, r) => addSheetSize(lib, r.family, { width: r.sizes[pickOf(r)].width, height: r.sizes[pickOf(r)].height }, have[r.family] ?? 0), l))
    onClose()
  }

  return (
    <Modal title="Use bigger sheets" onClose={onClose} wide>
      <p className="dialog-lead">
        This lists a bigger sheet beside the glass you already have. Nothing you've recorded changes. Leave “You have” at 0 for sheets you still need to buy.
      </p>
      {rows.length > 1 && (
        <label className="row">
          <span>Set every colour to</span>
          <select value="" onChange={(e) => setAll(+e.target.value)}>
            <option value="" disabled>
              Choose a size…
            </option>
            {SHEET_SIZES.map((s, i) => (
              <option key={i} value={i}>
                {sizeText(s)} in
              </option>
            ))}
          </select>
        </label>
      )}
      <table className="plain-table">
        <thead>
          <tr>
            <th>Glass</th>
            <th>Largest now</th>
            <th>Use</th>
            <th>You have</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.family}>
              <td>
                <span className="glass-cell">
                  <Swatch glass={r.glass} size={22} />
                  <span>
                    {r.glass.name}
                    <span className={`cell-note ${r.tooBig ? 'bad' : ''}`}>{r.tooBig ? `${r.tooBig} of ${r.pieces} pieces too big` : 'every piece fits now'}</span>
                  </span>
                </span>
              </td>
              <td>{sizeText(r.now)}</td>
              <td>
                <select aria-label={`Sheet size for ${r.glass.name}`} value={pickOf(r)} onChange={(e) => setPicked({ ...picked, [r.family]: +e.target.value })}>
                  <option value={-1}>{r.sizes.length ? 'No change' : 'Already the largest'}</option>
                  {r.sizes.map((s, i) => (
                    <option key={i} value={i}>
                      {sizeText(s)} in{s.tooBig ? ` (${s.tooBig} still too big)` : ''}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  type="number"
                  className="count-input"
                  aria-label={`Sheets of ${r.glass.name} you have in the new size`}
                  min={0}
                  max={999}
                  disabled={pickOf(r) < 0}
                  value={have[r.family] ?? 0}
                  onChange={(e) => setHave({ ...have, [r.family]: Math.max(0, Math.min(999, Math.floor(+e.target.value || 0))) })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="hint">Give the pieces some glass first.</p>}
      <p className="hint">Need another size? Add it here in the nearest size, then change its width and height in My glass. To go back, delete the new size there.</p>
      <div className="form-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!chosen.length} onClick={apply}>
          {chosen.length ? `Add ${chosen.length} bigger sheet size${chosen.length === 1 ? '' : 's'}` : 'Choose a size'}
        </button>
      </div>
    </Modal>
  )
}
