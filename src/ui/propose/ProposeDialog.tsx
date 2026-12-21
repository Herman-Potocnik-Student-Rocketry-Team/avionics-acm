import { useMemo, useState } from 'react'
import { BUILD_BRANCH, BUILD_REPO, CONFIG_DIR } from '../../config'
import { diffLines, foldDiff, summariseChanges } from '../../core/diff'
import { validateProposal } from '../../core/system'
import { countBySeverity } from '../../core/validate'
import { stringifyBoard } from '../../core/yaml'
import { createPullRequest, editFileUrl, newFileUrl, parseRepo } from '../../data/github'
import { useBoardStatus } from '../../state/hooks'
import { useStore } from '../../state/store'
import { Dialog, Field } from '../common'

const TOKEN_KEY = 'acm.github.token'
const REPO_KEY = 'acm.github.repo'

function stored(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function timestamp(): string {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
}

export function ProposeDialog({ boardId, onClose }: { boardId: string; onClose: () => void }) {
  const { entry, board, own } = useBoardStatus(boardId)
  const boards = useStore((state) => state.boards)
  const [repoText, setRepoText] = useState(BUILD_REPO || stored(REPO_KEY))
  const [token, setToken] = useState(stored(TOKEN_KEY))
  const [remember, setRemember] = useState(() => {
    try {
      return localStorage.getItem(TOKEN_KEY) !== null
    } catch {
      return false
    }
  })
  const [title, setTitle] = useState(`configs: update ${boardId}`)
  const [note, setNote] = useState<{ kind: 'ok' | 'error' | 'busy'; text: string; url?: string } | null>(null)

  const text = useMemo(() => (board ? stringifyBoard(board) : ''), [board])
  const before = entry?.published?.text ?? ''
  const diff = useMemo(() => foldDiff(diffLines(before, text)), [before, text])
  const summary = useMemo(() => (board ? summariseChanges(entry?.published?.board ?? null, board) : []), [entry, board])
  // The verdict is the one the pull request will get: this file against the other boards as published,
  // because drafts of other boards in this browser are not part of the proposal.
  const counts = useMemo(() => {
    if (!board) return { error: 0, warning: 0, open: 0 }
    const published = Object.values(boards).flatMap((other) => other.published?.board ?? [])
    return countBySeverity([...own, ...validateProposal(board, published)])
  }, [board, boards, own])
  const otherDrafts = Object.values(boards).filter((other) => other.id !== boardId && other.draft).length
  if (!board || !entry) return null

  const isNew = !entry.published
  const path = `${CONFIG_DIR}/${board.id}.yaml`
  const repo = parseRepo(repoText)
  const ref = repo ? { repo, branch: BUILD_BRANCH } : null
  const changed = text !== before

  const copy = async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text)
      setNote({ kind: 'ok', text: `${path} copied to the clipboard.` })
      return true
    } catch {
      setNote({ kind: 'error', text: 'The browser blocked copying. Use Download instead.' })
      return false
    }
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${board.id}.yaml`
    link.click()
    URL.revokeObjectURL(url)
  }

  const editorUrl = ref ? (isNew ? newFileUrl(ref, CONFIG_DIR) : editFileUrl(ref, path)) : ''

  const openEditor = async () => {
    if (!ref) return
    try {
      if (!BUILD_REPO) localStorage.setItem(REPO_KEY, ref.repo)
    } catch {
      // Without storage the repository just has to be typed again next time.
    }
    // Both must start inside the click: the copy while this page still has focus, then the new tab.
    const copied = copy()
    window.open(editorUrl, '_blank', 'noopener')
    await copied
  }

  const openPullRequest = async () => {
    if (!ref || !token.trim()) return
    try {
      sessionStorage.setItem(TOKEN_KEY, token.trim())
      if (remember) localStorage.setItem(TOKEN_KEY, token.trim())
      else localStorage.removeItem(TOKEN_KEY)
      if (!BUILD_REPO) localStorage.setItem(REPO_KEY, ref.repo)
    } catch {
      // Without storage the token just has to be pasted again next time.
    }
    setNote({ kind: 'busy', text: 'Creating the branch, commit and pull request…' })
    try {
      const result = await createPullRequest({
        ...ref,
        token: token.trim(),
        path,
        content: text,
        title: title.trim() || `configs: update ${board.id}`,
        body: `${summary.map((line) => `- ${line}`).join('\n')}\n\nProposed from the Avionics Configuration Manager.`,
        headBranch: `config/${board.id}-${timestamp()}`,
      })
      setNote({ kind: 'ok', text: `Pull request #${result.number} is open.`, url: result.url })
    } catch (error) {
      setNote({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  return (
    <Dialog title={`Propose change: ${board.name}`} onClose={onClose}>
      <section className="stack">
        {!changed && <div className="notice">This board matches the published config. There is nothing to propose.</div>}
        {entry.stale && <div className="notice notice-warning">The published config changed after you started this draft. The diff below is against the current published file; check that you are not undoing someone else's change.</div>}
        {summary.length > 0 && <ul className="plain">{summary.map((line) => <li key={line}>{line}</li>)}</ul>}
        {counts.error > 0 ? (
          <div className="notice notice-error">
            {counts.error} error{counts.error === 1 ? '' : 's'} on this board. The checks on the pull request will fail until they are fixed.
          </div>
        ) : (
          <div className="notice notice-ok">
            No errors{counts.warning > 0 ? `, ${counts.warning} warning${counts.warning === 1 ? '' : 's'}` : ''}
            {counts.open > 0 ? `, ${counts.open} open item${counts.open === 1 ? '' : 's'} still to decide` : ''}.
          </div>
        )}
        {otherDrafts > 0 && (
          <p className="small muted">
            Checked the way the pull request will be: against the published configs of the other boards. Your edits to {otherDrafts} other board{otherDrafts === 1 ? '' : 's'} are separate proposals.
          </p>
        )}
      </section>

      <section className="stack">
        <span className="section-title">{path}</span>
        <pre className="diff" aria-label="Changes to the file">
          {diff.length === 0 && <div className="diff-skip">No changes</div>}
          {diff.map((line, index) =>
            line.type === 'skip' ? (
              <div key={index} className="diff-skip">
                ⋯ {line.count} unchanged line{line.count === 1 ? '' : 's'}
              </div>
            ) : (
              <div key={index} className={line.type === 'add' ? 'diff-add' : line.type === 'del' ? 'diff-del' : undefined}>
                {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                {line.text}
              </div>
            ),
          )}
        </pre>
      </section>

      <section className="stack">
        <span className="section-title">Send it for review</span>
        {!BUILD_REPO && (
          <Field label="GitHub repository" hint="owner/name. The published site fills this in by itself.">
            <input className="input mono" value={repoText} placeholder="owner/avionics-acm" onChange={(event) => setRepoText(event.target.value)} />
          </Field>
        )}
        <div className="inspector-actions">
          <button type="button" className="btn btn-primary" disabled={!ref || !changed} onClick={openEditor}>
            Copy and open GitHub editor
          </button>
          <button type="button" className="btn" onClick={copy}>
            Copy file
          </button>
          <button type="button" className="btn" onClick={download}>
            Download {board.id}.yaml
          </button>
        </div>
        <p className="small muted">
          GitHub's editor cannot be filled in from here, so the file is copied to your clipboard first.{' '}
          {isNew
            ? `On GitHub, name the file ${board.id}.yaml, paste, then commit to a new branch and open a pull request.`
            : 'On GitHub, select everything in the editor, paste, then commit to a new branch and open a pull request.'}{' '}
          {ref && (
            <a href={editorUrl} target="_blank" rel="noreferrer">
              Open the editor without copying
            </a>
          )}
        </p>

        <details>
          <summary>Or create the pull request from here (optional)</summary>
          <div className="stack" style={{ marginTop: '0.75rem' }}>
            <p className="small muted">
              Needs a fine-grained personal access token limited to this repository, with read and write access to Contents and Pull requests. The token stays in this browser and is sent
              only to api.github.com.
            </p>
            <Field label="Access token">
              <input className="input mono" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} />
            </Field>
            <label className="row small">
              <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
              Remember the token on this device (otherwise it is forgotten when the tab closes)
            </label>
            <Field label="Pull request title">
              <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            <div>
              <button type="button" className="btn" disabled={!ref || !token.trim() || !changed || note?.kind === 'busy'} onClick={openPullRequest}>
                Create pull request
              </button>
            </div>
          </div>
        </details>

        {note && (
          <div className={`notice ${note.kind === 'ok' ? 'notice-ok' : note.kind === 'error' ? 'notice-error' : ''}`} role="status">
            {note.text}{' '}
            {note.url && (
              <a href={note.url} target="_blank" rel="noreferrer">
                Open it on GitHub
              </a>
            )}
          </div>
        )}
      </section>
    </Dialog>
  )
}
