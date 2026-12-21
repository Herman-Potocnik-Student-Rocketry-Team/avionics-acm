// The two ways a draft reaches GitHub: a link to GitHub's own web editor, and
// (optionally, with a user-supplied token) a pull request opened through the REST API.

export interface RepoRef {
  /** owner/name */
  repo: string
  branch: string
}

export function parseRepo(text: string): string | null {
  const match = /^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(text.trim())
  return match ? `${match[1]}/${match[2]}` : null
}

/** GitHub's web editor for an existing file. GitHub offers no way to prefill it, so the user pastes. */
export function editFileUrl(ref: RepoRef, path: string): string {
  return `https://github.com/${ref.repo}/edit/${encodeURIComponent(ref.branch)}/${path}`
}

/** GitHub's "create new file" page in a folder. */
export function newFileUrl(ref: RepoRef, folder: string): string {
  return `https://github.com/${ref.repo}/new/${encodeURIComponent(ref.branch)}/${folder}`
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export interface PullRequestInput extends RepoRef {
  token: string
  /** Path of the file in the repository, e.g. configs/fc.yaml. */
  path: string
  content: string
  title: string
  body: string
  /** Branch to create for the change. */
  headBranch: string
  fetchImpl?: typeof fetch
}

export interface PullRequestResult {
  url: string
  number: number
}

/**
 * Create a branch from the base branch, commit one file to it and open a pull request.
 * Needs a token with Contents and Pull requests write access to the repository.
 */
export async function createPullRequest(input: PullRequestInput): Promise<PullRequestResult> {
  const doFetch = input.fetchImpl ?? fetch
  const api = `https://api.github.com/repos/${input.repo}`
  const call = async (step: string, method: string, url: string, body?: unknown, allow404 = false): Promise<any> => {
    const response = await doFetch(url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${input.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (allow404 && response.status === 404) return null
    const data: any = await response.json().catch(() => ({}))
    if (!response.ok) {
      const hint =
        response.status === 401
          ? ' Check that the token is valid and not expired.'
          : response.status === 403 || response.status === 404
            ? ' Check that the token has Contents and Pull requests write access to this repository.'
            : ''
      throw new Error(`${step} failed: ${data?.message ?? `HTTP ${response.status}`}.${hint}`)
    }
    return data
  }

  const base = await call('Reading the base branch', 'GET', `${api}/git/ref/heads/${encodeURIComponent(input.branch)}`)
  await call('Creating the branch', 'POST', `${api}/git/refs`, {
    ref: `refs/heads/${input.headBranch}`,
    sha: base.object.sha,
  })
  const existing = await call(
    'Reading the current file',
    'GET',
    `${api}/contents/${input.path}?ref=${encodeURIComponent(input.headBranch)}`,
    undefined,
    true,
  )
  await call('Committing the file', 'PUT', `${api}/contents/${input.path}`, {
    message: input.title,
    content: toBase64(input.content),
    branch: input.headBranch,
    ...(existing?.sha ? { sha: existing.sha } : {}),
  })
  const pull = await call('Opening the pull request', 'POST', `${api}/pulls`, {
    title: input.title,
    body: input.body,
    head: input.headBranch,
    base: input.branch,
  })
  return { url: pull.html_url, number: pull.number }
}
