import { useEffect, useRef, useState, type ReactNode } from 'react'

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="small muted">{hint}</span>}
    </label>
  )
}

/** Text field for an id: applied when the field loses focus, rejected with a message when unusable. */
export function IdField({ value, onCommit, label = 'Id', hint }: { value: string; onCommit: (next: string) => boolean; label?: string; hint?: string }) {
  const [text, setText] = useState(value)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setText(value)
    setBad(false)
  }, [value])
  return (
    <Field label={label} hint={bad ? 'Lowercase letters, digits and underscores, starting with a letter, not already used.' : hint}>
      <input
        className="input mono"
        value={text}
        aria-invalid={bad}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text === value) return
          setBad(!onCommit(text))
        }}
      />
    </Field>
  )
}

/**
 * Text input for a value that may not be empty. The field itself can be emptied while
 * typing, so a name can be deleted and retyped. The stored value follows the field
 * whenever there is text. A field left empty is an edit given up: it goes back to what
 * it held when the editing started.
 */
export function RequiredText({ value, onCommit, className = 'input', label }: { value: string; onCommit: (next: string) => void; className?: string; label?: string }) {
  const [text, setText] = useState(value)
  const [stored, setStored] = useState(value)
  const before = useRef(value)
  // The stored value changed (our own edit, or another row or device now shows here): show it.
  if (stored !== value) {
    setStored(value)
    setText(value)
  }
  return (
    <input
      className={className}
      aria-label={label}
      value={text}
      onFocus={() => (before.current = value)}
      onChange={(event) => {
        setText(event.target.value)
        if (event.target.value !== '') onCommit(event.target.value)
      }}
      onBlur={() => {
        if (text !== '') return
        // Deleting character by character stored each shorter name on the way; undo that too.
        setText(before.current)
        if (before.current !== value) onCommit(before.current)
      }}
    />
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
