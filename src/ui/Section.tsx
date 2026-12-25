import { useState, type ReactNode } from 'react'

const key = (id: string) => `gs-section-${id}`

/** A side-panel section that folds away; whether it's open is remembered. */
export function Section({ id, title, defaultOpen = true, children, badge }: { id: string; title: ReactNode; defaultOpen?: boolean; children: ReactNode; badge?: ReactNode }) {
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(key(id))
      return v === null ? defaultOpen : v === '1'
    } catch {
      return defaultOpen
    }
  })
  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(key(id), open ? '0' : '1')
    } catch {
      /* not remembered */
    }
  }
  return (
    <section className={`fold-section ${open ? 'open' : ''}`}>
      <h3>
        <button className="fold-head" aria-expanded={open} onClick={toggle}>
          <span className="fold-caret" aria-hidden>
            ▸
          </span>
          {title}
          {badge}
        </button>
      </h3>
      {open && <div className="fold-body">{children}</div>}
    </section>
  )
}
