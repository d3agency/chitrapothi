import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { Link2, X } from 'lucide-react'
import { z } from 'zod'
import { Clipboard } from './connections'
import type { request } from './workspace'

const link = z.object({ id: z.uuid(), label: z.string(), commenting: z.boolean(), created: z.number(), opened: z.number().nullable() })
const created = z.object({ share: link, token: z.string() })
type Link = z.infer<typeof link>
const tokensKey = 'chitrapothi.shares'

function savedTokens(): Record<string, string> {
  try {
    const parsed = z.record(z.string(), z.string()).safeParse(JSON.parse(localStorage.getItem(tokensKey) ?? '{}'))
    return parsed.success ? parsed.data : {}
  } catch { return {} }
}

function saveTokens(tokens: Record<string, string>) {
  try {
    localStorage.setItem(tokensKey, JSON.stringify(tokens))
  } catch { /* storage blocked: the link is shown until the dialog closes */ }
}

const date = (time: number) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function ShareLinks({ api, file, name, close }: { api: typeof request; file: string; name: string; close: () => void }) {
  const [links, setLinks] = useState<Link[]>()
  const [tokens, setTokens] = useState(savedTokens)
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const local = location.protocol === 'http:'

  async function run(action: () => Promise<void>) {
    setPending(true)
    setError('')
    const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.')
    await action().catch(fail)
    try {
      const { shares } = await api(`files/${file}/shares`)
      setLinks(link.array().parse(shares))
    } catch (e) { fail(e) }
    setPending(false)
  }

  function remember(next: Record<string, string>) {
    setTokens(next)
    saveTokens(next)
  }

  useEffect(() => { void run(async () => {}) }, [])
  return <div className="ws-form">
    <div className="ws-mcp-head">
      <h2><Link2/>Share {name}</h2>
      <button aria-label="Close" onClick={close}><X/></button>
    </div>
    <p>Anyone with a link can open this file and comment without an account. They see every visible artboard as you edit it. Hidden layers stay hidden.</p>
    <form className="ws-share-create" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        const result = created.parse(await api(`files/${file}/shares`, 'POST', { label: label.trim() }))
        remember({ ...savedTokens(), [result.share.id]: result.token })
        setLabel('')
      })
    }}>
      <input aria-label="Link label" placeholder="Label, such as Acme, Priya" maxLength={80} value={label} onChange={e => setLabel(e.target.value)}/>
      <button className="ws-primary" disabled={pending}>Create link</button>
    </form>
    {local && <p>This link only opens on this computer. To send it to a client, open Chitrapothi at its HTTPS address.</p>}
    {error && <div className="ws-error" role="alert">{error}</div>}
    <div className="ws-connections">
      <strong>Links</strong>
      {!links && <p>Loading links…</p>}
      {links?.length === 0 && <p>No links yet.</p>}
      {links?.slice().reverse().map(item => {
        const token = tokens[item.id]
        const url = token && `${location.origin}/share/${token}`
        return <div className="ws-share-link" key={item.id} aria-label={item.label || 'Untitled link'}>
          <div className="ws-connection">
            <div>{item.label || 'Untitled link'}<small>Created {date(item.created)} · {item.opened ? `Last opened ${date(item.opened)}` : 'Not opened yet'}</small></div>
            <button disabled={pending} onClick={() => {
              if (!confirm(`Revoke ${item.label || 'this link'}? Anyone using it loses access. Comments stay.`)) return
              void run(async () => {
                await api(`shares/${item.id}`, 'DELETE', {})
                const { [item.id]: _, ...rest } = savedTokens()
                remember(rest)
              })
            }}>Revoke</button>
          </div>
          {url ? <div className="ws-command"><code>{url}</code><Clipboard value={url} label="Copy link"/></div>
            : <p>Created on another device. Create a new link to share again.</p>}
          <label className="ws-check">
            <input type="checkbox" checked={item.commenting} disabled={pending} onChange={() => {
              setLinks(links.map(other => other.id === item.id ? { ...other, commenting: !item.commenting } : other))
              void run(async () => { await api(`shares/${item.id}`, 'PATCH', { commenting: !item.commenting }) })
            }}/>
            Allow comments
          </label>
        </div>
      })}
    </div>
  </div>
}

export function shareDialog(api: typeof request, file: string, name: string) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ws-dialog ws-mcp ws-share'
  dialog.setAttribute('aria-label', 'Share')
  document.body.append(dialog)
  const root = createRoot(dialog)
  dialog.onclose = () => { root.unmount(); dialog.remove() }
  root.render(<ShareLinks api={api} file={file} name={name} close={() => dialog.close()}/>)
  dialog.showModal()
}
