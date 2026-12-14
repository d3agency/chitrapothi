import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { parseDesign } from './model'

const anchor = z.object({
  layer: z.uuid().nullable(), fx: z.number().min(0).max(1), fy: z.number().min(0).max(1), x: z.number(), y: z.number(),
})
const comment = z.object({
  id: z.uuid(), role: z.enum(['owner', 'guest']), name: z.string(), body: z.string(), created: z.number(),
  mine: z.boolean(), email: z.string().optional(),
})
const thread = comment.extend({
  anchor, resolved: z.number().nullable(), replies: z.array(comment), link: z.string().nullable().optional(),
})
const feed = z.object({ etag: z.string(), name: z.string(), revision: z.number(), commenting: z.boolean(), threads: z.array(thread) })
const unchanged = z.object({ etag: z.string() })
const shared = z.object({ name: z.string(), revision: z.number(), document: z.unknown(), commenting: z.boolean() })

export type Anchor = z.infer<typeof anchor>
export type Comment = z.infer<typeof comment>
export type Thread = z.infer<typeof thread>
export type Feed = z.infer<typeof feed>
export type Draft = { name: string; email?: string; body: string } & ({ anchor: Anchor } | { thread: string })

export class RequestError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function send(url: string, method = 'GET', body?: object, headers: Record<string, string> = {}) {
  const init: RequestInit = { method, cache: 'no-store', signal: AbortSignal.timeout(20_000), headers }
  if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { ...headers, 'Content-Type': 'application/json' }
  }
  const response = await fetch(url, init).catch(() => {
    throw new RequestError(0, 'Couldn’t reach the server. Check your connection and try again.')
  })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = typeof result === 'object' && result && 'error' in result && typeof result.error === 'string'
      ? result.error : `Request failed (${response.status}).`
    throw new RequestError(response.status, message)
  }
  return result
}

export type Channel = {
  guest: boolean
  read: (seen?: string) => Promise<Feed | undefined>
  post: (draft: Draft) => Promise<Feed>
  resolve: (id: string, resolved: boolean) => Promise<Feed>
  remove: (id: string) => Promise<Feed>
}

function channel(guest: boolean, base: string, item: (id: string) => string, headers: () => Record<string, string>): Channel {
  const write = async (url: string, method: string, body: object) => feed.parse(await send(url, method, body, headers()))
  return {
    guest,
    async read(seen) {
      const result = await send(`${base}${seen ? `?seen=${encodeURIComponent(seen)}` : ''}`, 'GET', undefined, headers())
      if (seen && unchanged.strict().safeParse(result).success) return
      return feed.parse(result)
    },
    post: draft => write(base, 'POST', guest ? draft : { ...draft, email: undefined }),
    resolve: (id, resolved) => write(item(id), 'PATCH', { resolved }),
    remove: id => write(item(id), 'DELETE', {}),
  }
}

export function ownerChannel(file: string) {
  return channel(false, `/api/files/${file}/comments`, id => `/api/comments/${id}`, () => ({}))
}

export function guestChannel(token: string) {
  return channel(true, `/api/share/${token}/comments`, id => `/api/share/${token}/comments/${id}`,
    () => ({ 'X-Guest-Key': identity().key }))
}

export async function sharedDesign(token: string) {
  const result = shared.parse(await send(`/api/share/${token}`))
  return { ...result, document: parseDesign(result.document) }
}

export type Identity = { name: string; email: string; key: string }
const identityKey = 'chitrapothi.identity'
const storedIdentity = z.object({ name: z.string().max(40), email: z.string().max(254), key: z.string().regex(/^[0-9a-f]{64}$/) })
let remembered: Identity | undefined

export function identity(): Identity {
  if (remembered) return remembered
  try {
    const parsed = storedIdentity.safeParse(JSON.parse(localStorage.getItem(identityKey) ?? 'null'))
    if (parsed.success) return remembered = parsed.data
  } catch { /* storage blocked: keep the identity for this visit */ }
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  return rememberIdentity({ name: '', email: '', key })
}

export function rememberIdentity(next: Identity) {
  remembered = next
  try {
    localStorage.setItem(identityKey, JSON.stringify(next))
  } catch { /* storage blocked */ }
  return next
}

export type Connection = 'live' | 'reconnecting' | 'gone'

export function useFeed(source: Channel, onFeed?: (feed: Feed) => void) {
  const [current, setCurrent] = useState<Feed>()
  const [connection, setConnection] = useState<Connection>('live')
  const etag = useRef<string>(undefined)
  const writes = useRef(0)
  const listener = useRef(onFeed)
  listener.current = onFeed

  function apply(next: Feed) {
    writes.current++
    etag.current = next.etag
    setCurrent(next)
    listener.current?.(next)
  }

  useEffect(() => {
    let stopped = false
    let timer = 0
    let delay = 3000
    let running = false
    etag.current = undefined
    async function poll() {
      clearTimeout(timer)
      if (stopped || running) return
      if (document.hidden) {
        timer = window.setTimeout(poll, 3000)
        return
      }
      running = true
      const before = writes.current
      try {
        const next = await source.read(etag.current)
        if (stopped) return
        if (next && before === writes.current) apply(next)
        setConnection('live')
        delay = 3000
      } catch (error) {
        if (stopped) return
        if (error instanceof RequestError && error.status === 404) {
          setConnection('gone')
          return
        }
        delay = Math.min(delay * 2, 30_000)
        setConnection('reconnecting')
      } finally {
        running = false
      }
      if (!stopped) timer = window.setTimeout(poll, delay)
    }
    const wake = () => { if (!document.hidden) void poll() }
    document.addEventListener('visibilitychange', wake)
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [source])

  return { feed: current, connection, apply, setConnection }
}
