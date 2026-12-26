import { useEffect, useRef, useState, type ReactNode } from 'react'

const key = (id: string) => `gs-section-${id}`

/**
 * A side-panel section that folds away. Most remember whether you left them
 * open. A section given `openWhen` follows the work instead: it opens when it
 * is wanted (the panel's size before anything is drawn, say) and folds away
 * after; opening or closing it yourself holds until that changes.
 */
export function Section({ id, title, defaultOpen = true, openWhen, children, badge, note }: { id: string; title: ReactNode; defaultOpen?: boolean; openWhen?: boolean; children: ReactNode; badge?: ReactNode; note?: ReactNode }) {
  const auto = openWhen !== undefined
  const [open, setOpen] = useState(() => {
    if (auto) return openWhen
    try {
      const v = localStorage.getItem(key(id))
      return v === null ? defaultOpen : v === '1'
    } catch {
      return defaultOpen
    }
  })
  // follow the work when it changes
  const was = useRef(openWhen)
  useEffect(() => {
    if (auto && was.current !== openWhen) setOpen(!!openWhen)
    was.current = openWhen
  }, [auto, openWhen])
  const toggle = () => {
    setOpen(!open)
    if (auto) return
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
          {!open && note && <span className="fold-note">{note}</span>}
        </button>
      </h3>
      {open && <div className="fold-body">{children}</div>}
    </section>
  )
}
