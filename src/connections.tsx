import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { Check, Copy, Plug, X } from 'lucide-react'
import { z } from 'zod'
import type { request } from './workspace'

const connection = z.object({
  id: z.uuid(), name: z.string(), access: z.enum(['edit', 'read']), last_used: z.number().nullable(),
})
const redirect = z.object({ redirect: z.url() })

export function Clipboard({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  return <button type="button" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch { setFailed(true) }
  }}>{copied ? <Check/> : <Copy/>}{failed ? 'Clipboard blocked' : copied ? 'Copied' : label}</button>
}

const guides = {
  claude: 'In a terminal, run the command below. Then open Claude Code, type /mcp, choose chitrapothi and Authenticate.',
  capy: 'In Capy, open Settings → MCP & plugins → Add server. Paste the URL, keep Streamable HTTP and Sign in, then Connect.',
  desktop: 'In Claude, open Settings → Connectors → Add custom connector. Paste the URL and connect.',
}

function Connections({ api, close }: { api: typeof request; close: () => void }) {
  const [clients, setClients] = useState<z.infer<typeof connection>[]>()
  const [error, setError] = useState('')
  const [target, setTarget] = useState<keyof typeof guides>('claude')
  const url = `${location.origin}/mcp`
  const local = location.protocol === 'http:'
  const command = `claude mcp add --transport http chitrapothi ${url}`
  async function refresh() {
    try {
      const { clients } = await api('connections')
      setClients(connection.array().parse(clients))
    } catch { setError('Unable to load connections.') }
  }
  useEffect(() => { void refresh() }, [])
  return <div className="ws-form">
    <div className="ws-mcp-head">
      <h2><Plug/>Connect an AI app</h2>
      <button aria-label="Close" onClick={close}><X/></button>
    </div>
    {error && <div className="ws-error" role="alert">{error}</div>}
    <div>
      <strong>Server URL</strong>
      <div className="ws-command"><code>{url}</code><Clipboard value={url} label="Copy"/></div>
      <p>Add this URL as a remote MCP server. The app opens Chitrapothi to sign in and asks you to allow access.</p>
    </div>
    <div className="ws-clients">
      <button aria-pressed={target === 'claude'} onClick={() => setTarget('claude')}>Claude Code</button>
      <button aria-pressed={target === 'capy'} onClick={() => setTarget('capy')}>Capy</button>
      <button aria-pressed={target === 'desktop'} onClick={() => setTarget('desktop')}>Claude app</button>
    </div>
    <div>
      <p>{guides[target]}</p>
      {target === 'claude' && <div className="ws-command"><code>{command}</code><Clipboard value={command} label="Copy"/></div>}
      {local && target !== 'claude' && <p>This app connects from the internet, so it needs your HTTPS address, such as https://chitrapothi.d3tech.agency/mcp. A local address only works for apps on this computer.</p>}
    </div>
    <div className="ws-connections">
      <strong>Connected apps</strong>
      {!clients && <p>Loading apps…</p>}
      {clients?.length === 0 && <p>No apps connected yet.</p>}
      {clients?.map(client => <div className="ws-connection" key={client.id}>
        <div>{client.name}<small>{client.access === 'edit' ? 'Can edit' : 'Read only'} · {client.last_used ? `Last used ${new Date(client.last_used).toLocaleString()}` : 'Not used yet'}</small></div>
        <button onClick={async () => {
          if (!confirm(`Disconnect ${client.name}?`)) return
          try {
            await api('connections', 'DELETE', { id: client.id })
            await refresh()
          } catch { setError('Could not disconnect this app.') }
        }}>Disconnect</button>
      </div>)}
    </div>
  </div>
}

export function agentDialog(api: typeof request) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ws-dialog ws-mcp'
  dialog.setAttribute('aria-label', 'MCP connections')
  document.body.append(dialog)
  const root = createRoot(dialog)
  dialog.onclose = () => { root.unmount(); dialog.remove() }
  root.render(<Connections api={api} close={() => dialog.close()}/>)
  dialog.showModal()
}

function Consent({ api }: { api: typeof request }) {
  const query = location.search.slice(1)
  const [app, setApp] = useState<{ client: string; host: string }>()
  const [error, setError] = useState('')
  const [access, setAccess] = useState<'edit' | 'read'>('edit')
  const [pending, setPending] = useState(false)
  useEffect(() => {
    api('oauth/request', 'POST', { query }).then(result => {
      if ('redirect' in result) return location.replace(redirect.parse(result).redirect)
      setApp(z.object({ client: z.string(), host: z.string() }).parse(result))
    }).catch(e => setError(e instanceof Error ? e.message : 'This connection request is invalid.'))
  }, [])
  async function decide(decision: 'allow' | 'deny') {
    setPending(true)
    try {
      location.replace(redirect.parse(await api('oauth/approve', 'POST', { query, decision, access })).redirect)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to finish connecting.')
      setPending(false)
    }
  }
  return <div className="ws-form ws-mcp ws-consent">
    <h2><Plug/>Connect an AI app</h2>
    {error ? <div className="ws-error" role="alert">{error}</div> : !app ? <p>Checking the request…</p> : <>
      <p>Allow <strong>{app.client}</strong> ({app.host}) to use your Chitrapothi designs?</p>
      <label className="ws-field">
        <span>Access</span>
        <select aria-label="Access" value={access} onChange={e => setAccess(e.target.value === 'read' ? 'read' : 'edit')}>
          <option value="edit">View and edit designs</option>
          <option value="read">View designs only</option>
        </select>
      </label>
      <p>{access === 'edit' ? 'It can read, create and change any design, upload images and move files to trash.' : 'It can read designs and images, take screenshots and export. It cannot make changes.'} Disconnect it any time from MCP in the file list.</p>
      <button className="ws-primary" disabled={pending} onClick={() => decide('allow')}>Allow access</button>
      <button disabled={pending} onClick={() => decide('deny')}>Cancel</button>
    </>}
  </div>
}

export function consentScreen(root: HTMLElement, api: typeof request) {
  const screen = document.createElement('div')
  screen.className = 'ws-screen'
  root.replaceChildren(screen)
  createRoot(screen).render(<Consent api={api}/>)
}
