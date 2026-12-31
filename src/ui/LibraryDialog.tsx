import { useState } from 'react'
import { uid } from '../model/defaults'
import { loadPhoto, TYPE_LABEL } from '../model/glass'
import { GLASS_TYPES, type GlassSheet } from '../model/types'
import { formatFraction } from '../model/units'
import { useStore } from '../store/store'
import { usePieces } from '../store/analysis'
import { NumInput } from './NumInput'
import { Modal } from './Modal'
import { PriceInput, SizePicker } from './SizePicker'

export function Swatch({ glass, size = 36 }: { glass: GlassSheet; size?: number }) {
  return (
    <span
      className="swatch"
      style={{
        width: size,
        height: size,
        background: glass.photo ? `center / cover url(${glass.photo})` : glass.color,
      }}
    >
      {glass.grain !== 'none' && <span className={`grain-mark ${glass.grain}`} />}
    </span>
  )
}

export const sizeLabel = (g: GlassSheet) => `${formatFraction(g.width)} × ${formatFraction(g.height)} in`

const blank = (): GlassSheet => ({
  id: uid('g_'),
  name: '',
  color: '#7fb8e6',
  type: 'cathedral',
  width: 12,
  height: 12,
  quantity: 1,
  grain: 'none',
})

function GlassForm({ initial, onSave, onCancel }: { initial: GlassSheet; onSave: (g: GlassSheet) => void; onCancel: () => void }) {
  const [g, setG] = useState<GlassSheet>(initial)
  const [busy, setBusy] = useState(false)
  const [photoErr, setPhotoErr] = useState(false)
  const set = (patch: Partial<GlassSheet>) => setG((x) => ({ ...x, ...patch }))
  return (
    <form
      className="glass-form"
      onSubmit={(e) => {
        e.preventDefault()
        onSave({ ...g, name: g.name.trim() || 'Unnamed glass' })
      }}
    >
      <div className="form-photo">
        <div className="photo-box" style={{ aspectRatio: `${g.width} / ${g.height}` }}>
          {g.photo ? <img src={g.photo} alt="" /> : <div style={{ background: g.color, width: '100%', height: '100%' }} />}
          {g.grain !== 'none' && <span className={`grain-arrows ${g.grain}`} />}
        </div>
        <label className="button file">
          {busy ? 'Loading…' : g.photo ? 'Replace photo' : 'Add photo'}
          <input
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              setBusy(true)
              setPhotoErr(false)
              try {
                const { dataUrl, avg } = await loadPhoto(f)
                set({ photo: dataUrl, color: avg })
              } catch {
                setPhotoErr(true)
              } finally {
                setBusy(false)
              }
            }}
          />
        </label>
        {photoErr && <p className="warn-text">That picture couldn’t be opened. Try a JPG or PNG.</p>}
        {g.photo && (
          <button type="button" className="link" onClick={() => set({ photo: undefined })}>
            Remove photo
          </button>
        )}
      </div>
      <div className="form-fields">
        <label className="field">
          Name
          <input autoFocus value={g.name} placeholder="e.g. Ruby Red Cathedral" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <div className="field-row">
          <label className="field">
            Colour
            <input type="color" value={g.color} onChange={(e) => set({ color: e.target.value })} />
          </label>
          <label className="field grow">
            Type
            <select value={g.type} onChange={(e) => set({ type: e.target.value as GlassSheet['type'] })}>
              {GLASS_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field-row">
          <SizePicker value={g} onChange={({ width, height }) => set({ width, height })} />
          <label className="field">
            Quantity
            <NumInput value={g.quantity} min={0} max={999} whole onChange={(quantity) => set({ quantity })} style={{ width: 70 }} />
          </label>
        </div>
        {!g.isScrap && (
          <label className="field">
            Price per sheet (optional, for the shopping list)
            <PriceInput value={g.price} onChange={(price) => set({ price })} />
          </label>
        )}
        <label className="field">
          Grain direction
          <select value={g.grain} onChange={(e) => set({ grain: e.target.value as GlassSheet['grain'] })}>
            <option value="none">No grain (cut any way)</option>
            <option value="horizontal">Runs across the width</option>
            <option value="vertical">Runs along the height</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={!!g.isScrap} onChange={(e) => set({ isScrap: e.target.checked })} /> This is a scrap / offcut
        </label>
        <label className="field">
          Notes
          <textarea rows={2} value={g.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} />
        </label>
        <div className="form-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save glass
          </button>
        </div>
      </div>
    </form>
  )
}

export function LibraryDialog({ onClose }: { onClose: () => void }) {
  const library = useStore((s) => s.library)
  const { setLibrary } = useStore.getState()
  const [editing, setEditing] = useState<GlassSheet | null>(null)
  const [filter, setFilter] = useState('')
  const [deleting, setDeleting] = useState<string | null>(null)
  const { pieces, assigned } = usePieces()
  const usedOn = (id: string) => pieces.filter((p) => assigned.get(p.id)?.glassId === id).length

  if (editing)
    return (
      <Modal title={library.some((g) => g.id === editing.id) ? 'Edit glass' : 'Add glass'} onClose={() => setEditing(null)} wide>
        <GlassForm
          initial={editing}
          onCancel={() => setEditing(null)}
          onSave={(g) => {
            setLibrary((l) => (l.some((x) => x.id === g.id) ? l.map((x) => (x.id === g.id ? g : x)) : [...l, g]))
            setEditing(null)
          }}
        />
      </Modal>
    )

  const shown = library.filter((g) => (g.name + ' ' + g.type).toLowerCase().includes(filter.toLowerCase()))
  const totalSheets = library.reduce((s, g) => s + g.quantity, 0)
  const totalArea = library.reduce((s, g) => s + g.quantity * g.width * g.height, 0)

  return (
    <Modal title="My glass" onClose={onClose} wide>
      <div className="lib-toolbar">
        <input placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="hint">
          {library.length} kinds · {totalSheets} pieces of glass · {totalArea.toFixed(0)} sq in
        </span>
        <button className="primary" onClick={() => setEditing(blank())}>
          + Add glass
        </button>
      </div>
      <div className="lib-grid">
        {shown.map((g) => (
          <div key={g.id} className={`lib-card ${g.quantity === 0 ? 'empty' : ''}`}>
            <Swatch glass={g} size={56} />
            <div className="lib-info">
              <div className="lib-name">
                {g.name}
                {g.isScrap && <span className="tag">scrap</span>}
              </div>
              <div className="lib-meta">{TYPE_LABEL[g.type]}</div>
              <div className="lib-meta">
                {sizeLabel(g)} · grain {g.grain === 'none' ? 'none' : g.grain === 'horizontal' ? '↔' : '↕'}
              </div>
              <div className="qty">
                <button onClick={() => setLibrary((l) => l.map((x) => (x.id === g.id ? { ...x, quantity: Math.max(0, x.quantity - 1) } : x)))} aria-label="Fewer">
                  −
                </button>
                <span>× {g.quantity}</span>
                <button onClick={() => setLibrary((l) => l.map((x) => (x.id === g.id ? { ...x, quantity: x.quantity + 1 } : x)))} aria-label="More">
                  +
                </button>
              </div>
            </div>
            <div className="lib-actions">
              <button className="link" onClick={() => setEditing(g)}>
                Edit
              </button>
              <button className="link" onClick={() => setEditing({ ...g, id: uid('g_'), name: g.name + ' copy', parentId: g.isScrap ? g.parentId : undefined })}>
                Duplicate
              </button>
              {deleting === g.id ? (
                <>
                  <button className="link danger" onClick={() => setLibrary((l) => l.filter((x) => x.id !== g.id))}>
                    {usedOn(g.id) ? `Delete? It’s on ${usedOn(g.id)} ${usedOn(g.id) === 1 ? 'piece' : 'pieces'} here` : 'Really delete?'}
                  </button>
                  <button className="link" onClick={() => setDeleting(null)}>
                    Keep
                  </button>
                </>
              ) : (
                <button className="link danger" onClick={() => setDeleting(g.id)}>
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
        {!shown.length && <p className="hint">{library.length ? `Nothing matches “${filter}”.` : 'No glass yet. Add the sheets you own.'}</p>}
      </div>
    </Modal>
  )
}
