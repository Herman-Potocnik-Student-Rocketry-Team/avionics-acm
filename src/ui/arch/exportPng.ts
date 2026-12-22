// Download what is on a canvas as a PNG, for reports and slides.
//
// The picture is always in the light theme, on white: it is going onto a page. The
// library reads the colours from the page as it is shown, so the light colours are
// switched on for the canvas for the moment the picture is taken.

const PADDING = 40
/** Longest side of the picture in pixels. Keeps a very large diagram within what a browser can draw. */
const LONGEST = 8192

/**
 * Parts of the canvas that are tools or the state of the work, not the design: handles, the marks of
 * findings, and on a board's frame the dot for unproposed edits, the counts of findings and the link to its editor.
 */
const NOT_DRAWN = ['react-flow__handle', 'react-flow__resize-control', 'arch-hub', 'arch-flag', 'arch-frame-state']

export interface ExportArea {
  x: number
  y: number
  width: number
  height: number
}

/**
 * `canvas` is the element around the diagram (it gets the light colours); `area` is
 * what to capture, in canvas coordinates, as the diagram library reports its bounds.
 */
export async function exportPng(canvas: HTMLElement, area: ExportArea, fileName: string): Promise<void> {
  const viewport = canvas.querySelector<HTMLElement>('.react-flow__viewport')
  if (!viewport) throw new Error('There is no diagram to export.')
  const { toBlob } = await import('html-to-image')
  const width = Math.ceil(area.width + 2 * PADDING)
  const height = Math.ceil(area.height + 2 * PADDING)
  const flowRoot = canvas.querySelector<HTMLElement>('.react-flow')

  canvas.classList.add('force-light')
  flowRoot?.classList.add('light')
  try {
    const blob = await toBlob(viewport, {
      backgroundColor: '#ffffff',
      width,
      height,
      pixelRatio: Math.min(2, LONGEST / Math.max(width, height)),
      // The app uses fonts that are already on the machine; there is nothing to embed.
      skipFonts: true,
      style: { width: `${width}px`, height: `${height}px`, transform: `translate(${PADDING - area.x}px, ${PADDING - area.y}px) scale(1)` },
      filter: (node) => !(node instanceof Element) || !NOT_DRAWN.some((name) => node.classList.contains(name)),
    })
    if (!blob) throw new Error('The browser could not draw the picture.')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.append(link)
    link.click()
    link.remove()
    // The download has the data by now; give the browser a moment before letting go of it.
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  } finally {
    canvas.classList.remove('force-light')
    flowRoot?.classList.remove('light')
  }
}

/** Two frames: enough for a state change to reach the screen before the picture is taken. */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
}
