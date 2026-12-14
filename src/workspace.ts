import { formatVersion, NewerFormatError, parseDesign, previewDesign, type Design } from './model'
import { artboards, assetIds, exampleDocument, examples, type Example } from './examples'
import './workspace.css'
import { agentDialog, consentScreen } from './connections'

const previews: Record<string, string> = import.meta.glob('../examples/*.png', { eager: true, query: '?url', import: 'default' })
const exampleAssets: Record<string, string> = import.meta.glob('../examples/assets/*', { eager: true, query: '?url', import: 'default' })

async function uploadExampleAssets(document: Design) {
  for (const id of assetIds(document)) {
    const [path, url] = Object.entries(exampleAssets).find(([path]) => path.includes(`/${id}.`)) ?? []
    if (!path || !url) throw new Error('This example is missing an image. Please reinstall Chitrapothi.')
    const blob = await (await fetch(url)).blob()
    const type = path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg'
    await request('assets', 'POST', new File([blob], path.split('/').pop() ?? id, { type }))
  }
}

type Bridge = {
  selection: () => string[]
  receive: (steps: Design[], selection?: string[], name?: string) => void
}

export type EditorOptions = {
  fileId: string
  name: string
  document: Design
  readOnly: boolean
  save: (doc: Design) => void
  upload: (file: File) => Promise<string>
  back: () => void
  status: HTMLElement
  attach: (bridge: Bridge) => void
  agents: () => void
}

type Editor = (mount: HTMLElement, options: EditorOptions) => () => void
type FileInfo = { id: string; name: string; updated: number; trashed: boolean; revision: number }
type OpenFile = { file: FileInfo; document: Design; writable: boolean; newer?: string }

class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(): never {
  throw new Error('Unexpected server response. Please try again.')
}

function fileInfo(value: unknown): FileInfo {
  if (!record(value)) invalid()
  const { id, name, updated, trashed, revision } = value
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id) || typeof name !== 'string' ||
    typeof updated !== 'number' || typeof trashed !== 'boolean' || typeof revision !== 'number') invalid()
  return { id, name, updated, trashed, revision }
}

export async function request(path: string, method = 'GET', data?: object) {
  const options: RequestInit = { method, cache: 'no-store', signal: AbortSignal.timeout(20_000) }
  if (data !== undefined) {
    options.body = data instanceof File ? data : JSON.stringify(data)
    options.headers = { 'Content-Type': data instanceof File ? data.type : 'application/json' }
  }
  const response = await fetch(`/api/${path}`, options).catch(() => {
    throw new ApiError(0, 'Couldn’t reach the server. Check your connection and try again.')
  })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(response.status, record(result) && typeof result.error === 'string'
      ? result.error : `Request failed (${response.status}).`)
  }
  if (!record(result)) invalid()
  return result
}

async function openFile(path: string, writer: string): Promise<OpenFile> {
  const { file, document, writable } = await request(`${path}/open`, 'POST', { writer })
  if (typeof writable !== 'boolean') invalid()
  try {
    return { file: fileInfo(file), document: parseDesign(document), writable }
  } catch (e) {
    if (!(e instanceof NewerFormatError)) throw e
    let preview: Design
    try {
      preview = previewDesign(document)
    } catch {
      throw e
    }
    return { file: fileInfo(file), document: preview, writable: false, newer: e.message }
  }
}

async function upload(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.')
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose an image no larger than 8 MiB.')
  const { id } = await request('assets', 'POST', file)
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) invalid()
  return id
}

const paths = {
  mark: 'M1 10 23 2l-7.2 16-5.4-5.2L19 5.7 8.1 11.8ZM2 14l5.6 1.2 7 6.7L9 20Z',
  file: 'M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10ZM13 3v7h7M8 15h8',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m6-13 5 5-5 5m5-5H9',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  rename: 'm4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1Zm10-10 4 4',
  copy: 'M8 8h13v13H8zM4 16H3V3h13v1',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  restore: 'M4 4v6h6m-6 0a8.5 8.5 0 1 1 .8 7',
  check: 'm4 12 5 5L20 6',
  connect: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v3',
  comment: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
}

function icon(name: keyof typeof paths) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', name === 'mark' ? 'currentColor' : 'none')
  svg.setAttribute('stroke', name === 'mark' ? 'none' : 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  return svg
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

function button(label: string, action: () => void, style = '') {
  const node = el('button', style, label)
  node.type = 'button'
  node.onclick = action
  return node
}

function form(title: string, submit: string, action: (value: string) => Promise<void>) {
  const node = el('form', 'ws-form')
  const input = el('input')
  input.required = true
  const error = el('div', 'ws-error')
  error.role = 'alert'
  const send = el('button', 'ws-primary', submit)
  const actions = el('div', 'ws-actions')
  actions.append(send)
  node.append(el('h2', '', title), input, error, actions)
  node.onsubmit = async event => {
    event.preventDefault()
    if (send.disabled) return
    send.disabled = true
    error.textContent = ''
    try {
      await action(input.value)
    } catch (e) {
      error.textContent = message(e)
      input.select()
    } finally {
      send.disabled = false
    }
  }
  return { node, input, actions }
}

function auth(configured: boolean, success: () => void) {
  const { node, input } = form('Chitrapothi', configured ? 'Sign in' : 'Create password', async password => {
    await request(configured ? 'login' : 'setup', 'POST', { password })
    input.value = ''
    success()
  })
  node.classList.add('ws-auth')
  node.prepend(icon('mark'))
  input.type = 'password'
  input.name = 'password'
  input.autocomplete = configured ? 'current-password' : 'new-password'
  input.placeholder = configured ? 'Password' : 'New password'
  input.setAttribute('aria-label', input.placeholder)
  input.minLength = 12
  input.before(el('p', '', configured ? 'Sign in to your workspace.' : 'Set a workspace password with at least 12 characters.'))
  return node
}

function openThreads(value: unknown) {
  const counts: Record<string, number> = {}
  if (record(value) && record(value.open)) {
    for (const [id, count] of Object.entries(value.open)) if (typeof count === 'number') counts[id] = count
  }
  return counts
}

function library(files: FileInfo[], reload: () => void) {
  let open: Record<string, number> = {}
  const view = el('div', 'ws-page')
  const bar = el('header')
  const brand = el('strong', 'ws-brand', 'Chitrapothi')
  brand.prepend(icon('mark'))
  const error = el('div', 'ws-error')
  error.role = 'alert'
  const signOut = button('Sign out', async () => {
    try {
      await request('logout', 'POST', {})
      reload()
    } catch (e) {
      error.textContent = message(e)
    }
  })
  signOut.prepend(icon('logout'))
  const actions = el('div', 'ws-mcp-head')
  const mcp = button('MCP', () => agentDialog(request))
  mcp.prepend(icon('connect'))
  actions.append(mcp, signOut)
  bar.append(brand, actions)
  const content = el('main')
  const starters = el('div', 'ws-starters')
  const tools = el('div', 'ws-tools')
  const searchBox = el('label', 'ws-search')
  const search = el('input')
  search.type = 'search'
  search.placeholder = 'Search files'
  search.setAttribute('aria-label', search.placeholder)
  search.oninput = render
  searchBox.append(icon('search'), search)
  const list = el('div', 'ws-list')
  let trash = false
  const all = button('All files', () => switchTab(false))
  const bin = button('Trash', () => switchTab(true))
  bin.prepend(icon('trash'))
  tools.append(all, bin, searchBox)
  content.append(el('h1', '', 'Files'), starters, tools, error, list)
  view.append(bar, content)

  function switchTab(toTrash: boolean) {
    trash = toTrash
    search.value = ''
    error.textContent = ''
    render()
  }

  function named(title: string, submit: string, initial: string, save: (name: string) => Promise<void>) {
    const dialog = el('dialog', 'ws-dialog')
    dialog.setAttribute('aria-label', title)
    const { node, input, actions } = form(title, submit, async value => {
      if (!value.trim()) throw new Error('Enter a file name.')
      try {
        await save(value.trim())
        dialog.close()
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) reload()
        else throw e
      }
    })
    input.value = initial
    input.setAttribute('aria-label', 'File name')
    actions.prepend(button('Cancel', () => dialog.close()))
    dialog.append(node)
    view.append(dialog)
    dialog.onclose = () => dialog.remove()
    dialog.showModal()
    input.select()
  }

  function starter(example?: Example) {
    const title = example?.name ?? 'Blank file'
    const node = button('', () => named('New file', 'Create', example ? title : 'Untitled', async name => {
      const document: Design = example ? exampleDocument(example.id) : { version: formatVersion, layers: [] }
      await uploadExampleAssets(document)
      const file = fileInfo(await request('files', 'POST', { name, document }))
      if (view.isConnected) location.hash = `file/${file.id}`
    }), 'ws-starter')
    const [first] = example ? artboards(example) : []
    const art = el('span', !example ? 'ws-art ws-blank' : first && first.h > first.w * 2 ? 'ws-art ws-tall' : 'ws-art')
    art.setAttribute('aria-hidden', 'true')
    const preview = example && previews[`../examples/${example.id}.png`]
    if (preview) {
      const image = el('img')
      image.src = preview
      image.alt = ''
      art.append(image)
    } else art.append(el('span'))
    const label = el('span', 'ws-label', title)
    label.append(el('small', '', example ? artboards(example).map(({ w, h }) => `${w} × ${h}`).join(', ') : 'Start from scratch'))
    if (example) node.title = example.description
    node.append(art, label)
    return node
  }
  starters.append(starter(), ...examples.map(starter))
  const timer = window.setInterval(async () => {
    if (!view.isConnected) { clearInterval(timer); return }
    if (document.hidden || document.querySelector('dialog[open]')) return
    const before = files
    try {
      const [next, threads] = await Promise.all([request('files'), request('comments')])
      if (!view.isConnected || before !== files || document.querySelector('dialog[open]') || !Array.isArray(next.files)) return
      const updated = next.files.map(fileInfo)
      const counts = openThreads(threads)
      if (JSON.stringify(updated) !== JSON.stringify(files) || JSON.stringify(counts) !== JSON.stringify(open)) {
        files = updated
        open = counts
        render()
      }
    } catch { return }
  }, 3000)
  void request('comments').then(threads => {
    open = openThreads(threads)
    if (view.isConnected && Object.keys(open).length) render()
  }, () => {})

  function update(file: FileInfo) {
    files = [file, ...files.filter(f => f.id !== file.id)]
    error.textContent = ''
    render()
  }

  function render() {
    all.setAttribute('aria-pressed', String(!trash))
    bin.setAttribute('aria-pressed', String(trash))
    const query = search.value.trim().toLowerCase()
    const visible = files.filter(f => f.trashed === trash && f.name.toLowerCase().includes(query))
    visible.sort((a, b) => b.updated - a.updated)
    list.replaceChildren()
    if (!visible.length) {
      const empty = el('div', 'ws-empty', query ? 'No matching files' : trash ? 'Trash is empty' : 'No files yet')
      empty.prepend(icon(query ? 'search' : trash ? 'trash' : 'file'))
      list.append(empty)
    }
    for (const file of visible) {
      const path = `files/${file.id}`
      const row = el('div', 'ws-row')
      const name = trash ? el('span') : el('a')
      if (name instanceof HTMLAnchorElement) name.href = `#file/${file.id}`
      name.append(icon('file'), el('span', '', file.name))
      name.title = file.name
      const time = new Date(file.updated)
      const modified = el('time', '', time.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))
      modified.title = `Last edited ${time.toLocaleString()}`
      row.append(name)
      const threads = open[file.id]
      if (threads) {
        const count = el('small', 'ws-comments', String(threads))
        count.title = `${threads} open ${threads === 1 ? 'comment' : 'comments'}`
        count.setAttribute('aria-label', count.title)
        count.prepend(icon('comment'))
        row.append(count)
      }
      row.append(modified)
      function action(label: string, symbol: keyof typeof paths, run: () => void) {
        const control = button('', run)
        control.append(icon(symbol))
        control.title = label
        control.setAttribute('aria-label', `${label} ${file.name}`)
        row.append(control)
        return control
      }
      if (!trash) {
        action('Rename', 'rename', () => named('Rename file', 'Rename', file.name, async name => {
          update(fileInfo(await request(path, 'PATCH', { name })))
        }))
        action('Duplicate', 'copy', () => named('Duplicate file', 'Duplicate', `${file.name} copy`, async name => {
          search.value = ''
          update(fileInfo(await request(`${path}/copy`, 'POST', { name })))
        }))
      }
      const move = action(trash ? 'Restore' : 'Move to trash', trash ? 'restore' : 'trash', async () => {
        move.disabled = true
        try {
          update(fileInfo(await request(path, 'PATCH', { trashed: !file.trashed })))
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) reload()
          else error.textContent = message(e)
          move.disabled = false
        }
      })
      list.append(row)
    }
  }
  render()
  return view
}

function release(path: string, writer: string) {
  const endpoint = `${path}/close`
  const body = new Blob([JSON.stringify({ writer })], { type: 'application/json' })
  if (!navigator.sendBeacon?.(`/api/${endpoint}`, body)) {
    void request(endpoint, 'POST', { writer }).catch(() => {})
  }
}

type Problem = { kind: 'busy' | 'newer' | 'conflict' | 'offline' | 'session' | 'error'; reason: string }

function edit(root: HTMLElement, editor: Editor, opened: OpenFile, path: string, writer: string) {
  let { file, writable } = opened
  let saved = { document: opened.document }
  let latest = saved
  let problem: Problem | null = writable ? null
    : opened.newer ? { kind: 'newer', reason: opened.newer } : { kind: 'busy', reason: 'This file is open in another tab.' }
  let active = true
  let running: Promise<void> | undefined
  let debounce: number | undefined
  let renewed = Date.now()
  let cleanup: (() => void) | undefined
  const events = new AbortController()
  const status = el('div', 'ws-status')
  status.role = 'status'
  let bridge: Bridge | undefined
  let presence: Promise<void> | undefined
  let again = false
  let pointerDown = false
  function busy() {
    const active = document.hasFocus() ? document.activeElement : null
    const typing = active instanceof HTMLElement && root.contains(active) && (active.matches('input,textarea,select') || active.isContentEditable)
    const overlay = Array.from(root.querySelector('.studio')?.children ?? []).some(node => node.matches('.preview-overlay,.download-menu'))
    return pointerDown || !!running || latest !== saved || typing || overlay
  }
  function syncEditor(): Promise<void> {
    if (presence) {
      again = true
      return presence
    }
    presence = report().finally(() => {
      presence = undefined
      if (!again) return
      again = false
      return syncEditor()
    })
    return presence
  }
  async function report() {
    if (!active || !bridge || (problem && problem.kind !== 'busy')) return
    const connected = bridge
    const revision = file.revision
    try {
      const next = await request(`${path}/sync`, 'POST', {
        writer, revision, selection: connected.selection(), busy: busy(), focus: document.hasFocus(),
      })
      if (!active || connected !== bridge || revision !== file.revision || busy()) return
      const selection = Array.isArray(next.selection) && next.selection.every(item => typeof item === 'string') ? next.selection : undefined
      const name = typeof next.name === 'string' && next.name !== file.name ? next.name : undefined
      const steps: Design[] = []
      if (typeof next.revision === 'number' && next.revision > revision && next.document) {
        if (Array.isArray(next.steps)) steps.push(...next.steps.map(parseDesign))
        const design = parseDesign(next.document)
        steps.push(design)
        saved = latest = { document: design }
        file.revision = next.revision
      }
      if (name) file.name = name
      if (steps.length || selection || name) connected.receive(steps, selection, name)
    } catch (e) {
      if (active && e instanceof ApiError && [401, 409].includes(e.status)) heartbeat()
    }
  }

  function mount() {
    cleanup?.()
    const canvas = el('div', 'ws-editor')
    root.replaceChildren(canvas)
    cleanup = editor(canvas, {
      fileId: file.id, name: file.name, document: latest.document, readOnly: !writable, status, upload,
      attach(value) { bridge = value; void syncEditor() },
      agents: () => agentDialog(request),
      back: () => { location.hash = '' },
      save(doc) {
        if (!active || !writable || !canvas.isConnected) return
        latest = { document: doc }
        if (problem?.kind === 'error') problem = null
        show()
        clearTimeout(debounce)
        debounce = window.setTimeout(() => sync('save'), 350)
      },
    })
    show()
  }

  function show() {
    status.replaceChildren()
    status.title = problem?.reason ?? ''
    if (!problem) {
      if (latest === saved) status.append(icon('check'), 'Saved')
      else status.append('Saving…')
      return
    }
    const dirty = latest !== saved
    const label = dirty ? 'Save failed' : problem.kind === 'offline' ? 'Disconnected'
      : problem.kind === 'newer' ? 'Read only: newer format' : 'Read only'
    status.append(el('span', dirty ? 'ws-warning' : '', label))
    if (problem.kind === 'session') status.append(button('Sign in', signIn))
    else {
      if (problem.kind !== 'conflict' && problem.kind !== 'newer') status.append(button('Retry', () => sync('retry')))
      if (dirty) status.append(button('Save as copy', () => sync('copy')))
    }
    status.querySelectorAll('button').forEach(control => { control.disabled = !!running })
  }

  function signIn() {
    const dialog = el('dialog', 'ws-dialog')
    dialog.setAttribute('aria-label', 'Sign in')
    const node = auth(true, () => {
      dialog.close()
      void sync('retry')
    })
    node.append(button('Cancel', () => dialog.close()))
    dialog.append(node)
    root.append(dialog)
    dialog.onclose = () => dialog.remove()
    dialog.showModal()
  }

  async function run(mode: 'save' | 'renew' | 'retry' | 'copy') {
    if (mode === 'copy') {
      if (writable) {
        writable = false
        mount()
      }
      const copy = fileInfo(await request('files', 'POST', { name: `${file.name.slice(0, 250)} copy`, document: latest.document }))
      if (active) {
        saved = latest
        location.hash = `file/${copy.id}`
      }
      return
    }
    if (mode === 'retry' && !writable) {
      const next = await openFile(path, writer)
      if (!active) {
        if (next.writable) release(path, writer)
        return
      }
      if (!next.writable) {
        problem = { kind: 'busy', reason: 'This file is open in another tab.' }
        return
      }
      if (latest !== saved && file.revision !== next.file.revision) {
        release(path, writer)
        problem = { kind: 'conflict', reason: 'This file changed elsewhere. Save your work as a copy.' }
        return
      }
      if (latest === saved) latest = saved = { document: next.document }
      file = next.file
      writable = true
      renewed = Date.now()
      problem = null
      mount()
    } else if (mode === 'renew' || mode === 'retry') {
      await request(`${path}/renew`, 'POST', { writer })
      renewed = Date.now()
      if (mode === 'renew' && problem?.kind === 'error') return
    }
    if (!writable) return
    while (active && latest !== saved) {
      const snapshot = latest
      file = fileInfo(await request(path, 'PUT', { writer, revision: file.revision, document: snapshot.document }))
      saved = snapshot
      if (Date.now() - renewed >= 10_000) {
        await request(`${path}/renew`, 'POST', { writer })
        renewed = Date.now()
      }
    }
    problem = null
  }

  function sync(mode: Parameters<typeof run>[0]): Promise<void> {
    if (running) return running
    if (!active || (mode === 'save' && problem)) return Promise.resolve()
    running = run(mode).catch(e => {
      if (!active) return
      const code = e instanceof ApiError ? e.status : 0
      const lost = code === 401 || code === 409 || code === 404
      const kind = code === 401 ? 'session' : lost ? 'busy' : code >= 400 && code < 500 ? 'error' : 'offline'
      problem = { kind, reason: message(e) }
      if (writable && (lost || Date.now() - renewed >= 35_000)) {
        writable = false
        mount()
      }
    }).finally(async () => {
      running = undefined
      if (active && latest === saved && !problem) await syncEditor()
      if (active) show()
    })
    if (problem) show()
    return running
  }

  function heartbeat() {
    if (writable) void sync('renew')
  }

  function guard(event: BeforeUnloadEvent) {
    if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur()
    if (latest !== saved) {
      event.preventDefault()
      event.returnValue = true
    }
  }

  mount()
  const timer = window.setInterval(heartbeat, 10_000)
  const syncTimer = window.setInterval(syncEditor, 1000)
  window.addEventListener('pointerdown', () => { pointerDown = true }, events)
  window.addEventListener('pointerup', () => { pointerDown = false }, events)
  window.addEventListener('pointercancel', () => { pointerDown = false }, events)
  window.addEventListener('blur', () => { pointerDown = false }, events)
  window.addEventListener('beforeunload', guard, events)
  window.addEventListener('pagehide', () => release(path, writer), events)
  window.addEventListener('pageshow', heartbeat, events)
  window.addEventListener('online', heartbeat, events)
  window.addEventListener('offline', () => {
    if (writable) {
      problem = { kind: 'offline', reason: 'You’re offline. Reconnect to save your changes.' }
      show()
    }
  }, events)
  window.addEventListener('focus', heartbeat, events)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void sync('save')
    else heartbeat()
  }, events)

  return async function leave() {
    clearTimeout(debounce)
    if (running || latest !== saved) await sync('save')
    if (latest !== saved && !confirm('Your changes haven’t been saved. Discard them and leave this file?')) return false
    active = false
    events.abort()
    clearInterval(timer)
    clearInterval(syncTimer)
    cleanup?.()
    release(path, writer)
    return true
  }
}

export function startWorkspace(root: HTMLElement, editor: Editor): void {
  let leave: ReturnType<typeof edit> | undefined
  let current = ''
  let loading = false

  async function route() {
    if (loading) return
    loading = true
    try {
      if (leave && !(await leave())) {
        history.replaceState(null, '', current)
        return
      }
      leave = undefined
      current = location.hash
      const screen = el('div', 'ws-screen')
      screen.append(el('p', '', 'Loading…'))
      root.replaceChildren(screen)
      const { configured, authenticated } = await request('session')
      if (typeof configured !== 'boolean' || typeof authenticated !== 'boolean') invalid()
      if (!authenticated) {
        screen.replaceChildren(auth(configured, route))
        return
      }
      if (location.pathname === '/oauth/authorize') {
        consentScreen(root, request)
        return
      }
      const id = /^#file\/([\w-]+)$/.exec(current)?.[1]
      if (!id) {
        const { files } = await request('files')
        if (!Array.isArray(files)) invalid()
        root.replaceChildren(library(files.map(fileInfo), route))
        return
      }
      const writer = crypto.randomUUID()
      const path = `files/${id}`
      const opened = await openFile(path, writer)
      if (current !== location.hash) release(path, writer)
      else leave = edit(root, editor, opened, path, writer)
    } catch (e) {
      const screen = el('div', 'ws-screen')
      screen.append(el('p', '', message(e)), button('Try again', route, 'ws-primary'))
      if (current) screen.append(button('Back to files', () => { location.hash = '' }))
      root.replaceChildren(screen)
    } finally {
      loading = false
      if (current !== location.hash) void route()
    }
  }

  window.addEventListener('hashchange', route)
  void route()
}
