import { useEffect, useRef, type ReactNode } from 'react'

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="small muted">{hint}</span>}
    </label>
  )
}

/** Modal dialog on the native <dialog> element: focus trap, Esc and backdrop come with it. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  narrow,
  wide,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  narrow?: boolean
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={narrow ? 'dialog dialog-narrow' : wide ? 'dialog dialog-wide' : 'dialog'}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close()
      }}
    >
      <div className="dialog-form">
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => ref.current?.close()} aria-label="Close">
            Close
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </dialog>
  )
}

export function SeverityBadges({ counts }: { counts: { error: number; warning: number; open: number } }) {
  return (
    <>
      {counts.error > 0 && (
        <span className="badge badge-error" title={`${counts.error} error${counts.error === 1 ? '' : 's'}`}>
          {counts.error}
        </span>
      )}
      {counts.warning > 0 && (
        <span className="badge badge-warning" title={`${counts.warning} warning${counts.warning === 1 ? '' : 's'}`}>
          {counts.warning}
        </span>
      )}
    </>
  )
}
