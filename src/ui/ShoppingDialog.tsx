import { useState } from 'react'
import { DEFAULT_SPARE, money, ownedText, rowNote, shoppingCsv, shoppingList, shoppingText, sizeText } from '../model/shopping'
import { countBought } from '../model/bought'
import { useLayoutPlan, usePieces } from '../store/analysis'
import { useStore } from '../store/store'
import { BiggerSheetsDialog } from './BiggerSheetsDialog'
import { LayoutProgress } from './LayoutProgress'
import { Swatch } from './LibraryDialog'
import { Modal } from './Modal'
import { hosted, saveFileOrWarn } from './save'
import { PriceInput } from './SizePicker'

/** What glass to buy for this project: sheets needed, owned and to buy for each colour. */
export function ShoppingDialog({ onClose }: { onClose: () => void }) {
  const project = useStore((s) => s.project)
  const library = useStore((s) => s.library)
  const { update, checkpoint, commitPending, setLibrary } = useStore.getState()
  const plan = useLayoutPlan()
  const [bigger, setBigger] = useState(false)
  const [message, setMessage] = useState('')
  const spare = project.layout.spare ?? DEFAULT_SPARE
  const list = shoppingList(plan.plans, library, spare, project.layout.edgeTrim)
  const tooBig = list.rows.reduce((t, r) => t + r.tooBig + r.stuck, 0)
  const { assigned } = usePieces()
  const bought = countBought(assigned.values())
  const some = list.rows.length + bought.length > 0
  const noGlass = plan.unassigned.length + plan.missingGlass.length

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shoppingText(list, project.name, bought))
      setMessage('Copied. Paste it into a message or note.')
    } catch {
      setMessage('Copying was blocked by the browser. Save the CSV file instead.')
    }
  }
  const csv = () => {
    const name = project.name.replace(/[^\w\- ]+/g, '').trim() || 'project'
    // the mark at the front tells spreadsheets the file is UTF-8
    saveFileOrWarn(`${name} shopping list.csv`, new Blob(['\ufeff' + shoppingCsv(list, bought)], { type: 'text/csv;charset=utf-8' }))
  }
  const print = () => {
    const done = () => {
      document.body.classList.remove('printing-list')
      window.removeEventListener('afterprint', done)
    }
    document.body.classList.add('printing-list')
    window.addEventListener('afterprint', done)
    window.print()
    setTimeout(done, 1000)
  }

  if (bigger) return <BiggerSheetsDialog onClose={() => setBigger(false)} />
  return (
    <Modal title="Shopping list" onClose={onClose} wide>
      {!plan.ready ? (
        <LayoutProgress plan={plan} />
      ) : !some ? (
        <p className="hint">Give the pieces some glass in the Glass step to see what to buy.</p>
      ) : (
        <div className="shopping">
          <h3 className="print-only">Glass for {project.name}</h3>
          <label className="row no-print">
            <span>Spare glass for breakages</span>
            <input
              type="number"
              className="count-input"
              min={0}
              max={100}
              step={5}
              value={spare}
              onFocus={() => checkpoint({ label: 'Spare glass' })}
              onBlur={() => commitPending()}
              onChange={(e) => update((p) => ({ ...p, layout: { ...p.layout, spare: Math.max(0, Math.min(100, Math.round(+e.target.value || 0))) } }), false)}
            />
            <span>%</span>
          </label>
          <p className="hint no-print">Leftovers and sheets you won't touch count as spare first; extra sheets are added only if they aren't enough.</p>
          <table className="plain-table">
            <thead>
              <tr>
                <th>Glass</th>
                <th>Sheet size</th>
                <th className="r">Needed</th>
                <th className="r">You have</th>
                <th className="r">To buy</th>
                <th className="r">Price per sheet</th>
                <th className="r">Cost</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.family}>
                  <td>
                    <span className="glass-cell">
                      {r.glass && <Swatch glass={r.glass} size={22} />}
                      <span>
                        {r.name}
                        <span className="cell-note">
                          {r.pieces} piece{r.pieces === 1 ? '' : 's'}
                        </span>
                        {rowNote(r) && <span className={`cell-note ${r.tooBig || r.stuck ? 'bad' : ''}`}>{rowNote(r)}</span>}
                      </span>
                    </span>
                  </td>
                  <td>{sizeText(r.size)}</td>
                  <td className="r">{r.needed}</td>
                  <td className="r">{ownedText(r)}</td>
                  <td className="r">
                    <strong>{r.buy}</strong>
                    {r.spare > 0 && <span className="cell-note">{r.spare} spare</span>}
                  </td>
                  <td className="r">
                    <span className="no-print">
                      <PriceInput label={`Price per sheet of ${r.name}`} value={r.price} onChange={(price) => setLibrary((l) => l.map((g) => (g.id === r.priceOf ? { ...g, price } : g)))} />
                    </span>
                    <span className="print-only">{r.price === undefined ? '' : money(r.price)}</span>
                  </td>
                  <td className="r">{r.cost === undefined ? '' : money(r.cost)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4}>Total</td>
                <td className="r">{list.buy}</td>
                <td className="r">{list.unpriced > 0 && <span className="cell-note">{list.unpriced} without a price</span>}</td>
                <td className="r">{list.total > 0 || !list.unpriced ? money(list.total) : ''}</td>
              </tr>
            </tfoot>
          </table>
          {bought.length > 0 && (
            <>
              <h3>Bought pieces</h3>
              <ul className="bought-list">
                {bought.map((b) => (
                  <li key={b.name + b.color}>
                    <span className="swatch" style={{ width: 18, height: 18, background: b.color }} /> {b.count} × {b.name}
                  </li>
                ))}
              </ul>
            </>
          )}
          {tooBig > 0 && (
            <p className="warn-text">
              {tooBig} piece{tooBig === 1 ? " doesn't" : "s don't"} fit the sheets listed, so the list is short.{' '}
              <button className="link no-print" onClick={() => setBigger(true)}>
                Use bigger sheets…
              </button>
            </p>
          )}
          {noGlass > 0 && (
            <p className="warn-text">
              {noGlass} piece{noGlass === 1 ? ' has' : 's have'} no glass yet and {noGlass === 1 ? "isn't" : "aren't"} counted.
            </p>
          )}
          <p className="hint no-print">Prices are yours to fill in, in your own currency. They're kept with the glass and can be left blank.</p>
        </div>
      )}
      <div className="form-actions no-print">
        {message && <span className="hint grow">{message}</span>}
        <button disabled={!plan.ready || !some} onClick={copy}>
          Copy as text
        </button>
        <button disabled={!plan.ready || !some} onClick={csv}>
          Save CSV
        </button>
        {!hosted && (
          <button className="primary" disabled={!plan.ready || !some} onClick={print}>
            Print
          </button>
        )}
      </div>
    </Modal>
  )
}
