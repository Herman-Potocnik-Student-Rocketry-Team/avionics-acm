// Tells typing apart from other edits, so the undo history can treat the text typed into
// one field as one step, and so the undo shortcut can leave text fields to the browser.

let focusSerial = 0
let typedSinceFocus = false

if (typeof document !== 'undefined') {
  document.addEventListener('focusin', () => {
    focusSerial++
    typedSinceFocus = false
  })
  document.addEventListener(
    'input',
    (event) => {
      if (event.target === document.activeElement && isTextField(event.target)) typedSinceFocus = true
    },
    true,
  )
}

const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'])

export function isTextField(element: unknown): boolean {
  if (typeof HTMLElement === 'undefined' || !(element instanceof HTMLElement)) return false
  if (element instanceof HTMLTextAreaElement) return true
  if (element instanceof HTMLInputElement) return !NOT_TEXT.has(element.type)
  return element.isContentEditable
}

/** A number that stays the same for as long as one text field keeps the focus. Null when the focus is anywhere else. */
export function typingKey(): number | null {
  if (typeof document === 'undefined') return null
  return isTextField(document.activeElement) ? focusSerial : null
}

/**
 * Whether the text field that has the focus was typed in since it got the focus. Only then
 * is the browser's own undo about that field: with nothing typed there, a browser reaches
 * for the last text typed in any other field.
 */
export function typedInFocusedField(): boolean {
  return typedSinceFocus && typeof document !== 'undefined' && isTextField(document.activeElement)
}
