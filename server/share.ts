import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { SQLOutputValue, SQLTagStore } from 'node:sqlite'
import { z } from 'zod'
import { NewerFormatError, parseDesign, type Design, type Layer } from '../src/model.ts'
import { HttpError, readJson } from './http.ts'

const controls = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g
const directions = /[\u202A-\u202E\u2066-\u2069]/g
const text = (max: number, single = false) => z.string().max(max * 4).transform(value => {
  const clean = value.replace(controls, '')
  return single ? clean.replace(directions, '').replace(/\s+/g, ' ') : clean
}).pipe(z.string().trim().min(1).max(max))
const name = text(40, true)
const body = text(2000)
const email = z.string().trim().max(254).pipe(z.email()).optional()
const coordinate = z.number().min(-1000000).max(1000000)
const fraction = z.number().min(0).max(1)
const anchor = z.strictObject({ layer: z.uuid().nullable(), fx: fraction, fy: fraction, x: coordinate, y: coordinate })
const guestPost = z.union([
  z.strictObject({ name, email, body, anchor }),
  z.strictObject({ name, email, body, thread: z.uuid() }),
])
const ownerPost = z.union([
  z.strictObject({ name, body, anchor }),
  z.strictObject({ name, body, thread: z.uuid() }),
])
const resolution = z.strictObject({ resolved: z.boolean() })
const label = z.string().max(320).transform(value => value.replace(controls, '').replace(directions, '')).pipe(z.string().trim().max(80))
const newShare = z.strictObject({ label: label.optional(), commenting: z.boolean().optional() })
const changeShare = newShare.refine(value => value.label !== undefined || value.commenting !== undefined)
const empty = z.strictObject({})

const maxComments = 2000
const maxShares = 20
const gone = () => new HttpError(404, 'This link is not available.')
const missing = () => new HttpError(404, 'Comment not found.')

export type Anchor = z.infer<typeof anchor>
type Viewer = { role: 'owner' } | { role: 'guest'; author: string | null; commenting: boolean }
type Link = { id: string; file: string; commenting: boolean; opened: number | null; name: string; revision: number }

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function withoutHidden(design: Design): Design {
  const visible = (layers: Layer[]): Layer[] => layers.flatMap((layer): Layer[] => {
    if (layer.hidden) return []
    return layer.kind === 'frame' ? [{ ...layer, children: visible(layer.children) }] : [layer]
  })
  return { ...design, layers: visible(design.layers) }
}

function shareInfo(row: Record<string, SQLOutputValue> | undefined) {
  if (!row) throw new HttpError(404, 'Link not found.')
  return {
    id: String(row.id), label: String(row.label), commenting: Boolean(row.commenting),
    created: Number(row.created), opened: row.opened === null ? null : Number(row.opened),
  }
}

function limiter(now: () => number) {
  const hits = new Map<string, number[]>()
  return function take(...buckets: [string, number][]) {
    const since = now() - 60_000
    if (hits.size > 5000) {
      for (const [key, times] of hits) if (!times.some(time => time > since)) hits.delete(key)
    }
    const lists = buckets.map(([key, limit]) => {
      const times = (hits.get(key) ?? []).filter(time => time > since)
      hits.set(key, times)
      return { times, limit }
    })
    if (lists.some(({ times, limit }) => times.length >= limit)) {
      throw new HttpError(429, 'Too many requests. Try again in a minute.')
    }
    for (const { times } of lists) times.push(now())
  }
}

export function shareApi(sql: SQLTagStore, now: () => number) {
  const take = limiter(now)
  const visibleAssets = new Map<string, { revision: number; ids: Set<string> }>()

  function resolve(token: string): Link {
    const row = sql.get`
      SELECT s.id, s.file_id, s.commenting, s.opened, f.name, f.revision FROM shares s
      JOIN files f ON f.id = s.file_id WHERE s.digest = ${digest(token)} AND f.trashed = 0
    `
    if (!row) throw gone()
    return {
      id: String(row.id), file: String(row.file_id), commenting: Boolean(row.commenting),
      opened: row.opened === null ? null : Number(row.opened), name: String(row.name), revision: Number(row.revision),
    }
  }

  function storedFile(id: string) {
    const row = sql.get`SELECT name, revision FROM files WHERE id = ${id}`
    if (!row) throw new HttpError(404, 'File not found.')
    return { name: String(row.name), revision: Number(row.revision) }
  }

  function guestDocument(link: Link) {
    const row = sql.get`SELECT document, revision FROM files WHERE id = ${link.file}`
    if (typeof row?.document !== 'string') throw gone()
    let design: Design
    try {
      design = parseDesign(JSON.parse(row.document))
    } catch (error) {
      if (error instanceof NewerFormatError) throw new HttpError(409, 'This design needs a newer version of Chitrapothi.')
      throw error
    }
    const visible = withoutHidden(design)
    const ids = new Set<string>()
    const collect = (layers: Layer[]) => {
      for (const layer of layers) {
        if (layer.kind === 'frame') collect(layer.children)
        if (layer.kind === 'image' && layer.asset !== 'sunset') ids.add(layer.asset)
      }
    }
    collect(visible.layers)
    visibleAssets.set(link.file, { revision: Number(row.revision), ids })
    return visible
  }

  function feed(file: string, info: { name: string; revision: number }, viewer: Viewer, seen?: string | null) {
    const owner = viewer.role === 'owner'
    const commenting = owner || viewer.commenting
    const rows = commenting ? sql.all`
      SELECT c.*, s.label AS link FROM comments c LEFT JOIN shares s ON s.id = c.share_id
      WHERE c.file_id = ${file} ORDER BY c.created, c.rowid
    ` : []
    const comment = (row: Record<string, SQLOutputValue>) => ({
      id: String(row.id), role: row.role === 'owner' ? 'owner' as const : 'guest' as const,
      name: String(row.name), body: String(row.body), created: Number(row.created),
      mine: owner || (row.author !== null && row.author === viewer.author),
      ...owner && typeof row.email === 'string' && { email: row.email },
    })
    const replies = new Map<string, ReturnType<typeof comment>[]>()
    for (const row of rows) {
      if (typeof row.thread !== 'string') continue
      const list = replies.get(row.thread) ?? []
      list.push(comment(row))
      replies.set(row.thread, list)
    }
    const threads = rows.filter(row => row.thread === null).map(row => ({
      ...comment(row),
      anchor: {
        layer: typeof row.layer === 'string' ? row.layer : null,
        fx: Number(row.fx), fy: Number(row.fy), x: Number(row.x), y: Number(row.y),
      },
      resolved: row.resolved === null ? null : Number(row.resolved),
      replies: replies.get(String(row.id)) ?? [],
      ...owner && { link: typeof row.link === 'string' ? row.link : null },
    }))
    const content = { name: info.name, revision: info.revision, commenting, threads }
    const etag = digest(JSON.stringify(content)).slice(0, 16)
    return seen === etag ? { etag } : { etag, ...content }
  }

  function insert(file: string, share: string | null, role: 'owner' | 'guest', author: string | null,
    input: z.infer<typeof guestPost>) {
    const id = randomUUID()
    const time = now()
    const mail = 'email' in input ? input.email ?? null : null
    const anchor = 'anchor' in input ? input.anchor : null
    const thread = 'thread' in input ? input.thread : null
    const result = sql.run`
      INSERT INTO comments(id, file_id, thread, share_id, role, author, name, email, body, layer, fx, fy, x, y, resolved, created)
      SELECT ${id}, ${file}, ${thread}, ${share}, ${role}, ${author}, ${input.name}, ${mail}, ${input.body},
        ${anchor?.layer ?? null}, ${anchor?.fx ?? null}, ${anchor?.fy ?? null}, ${anchor?.x ?? null}, ${anchor?.y ?? null}, NULL, ${time}
      WHERE (SELECT COUNT(*) FROM comments WHERE file_id = ${file}) < ${maxComments}
        AND (${thread} IS NULL OR EXISTS (
          SELECT 1 FROM comments WHERE id = ${thread} AND file_id = ${file} AND thread IS NULL))
    `
    if (!result.changes) {
      const count = Number(sql.get`SELECT COUNT(*) AS n FROM comments WHERE file_id = ${file}`?.n)
      if (count >= maxComments) throw new HttpError(409, 'This file has too many comments.')
      throw missing()
    }
    if (thread) sql.run`UPDATE comments SET resolved = NULL WHERE id = ${thread}`
  }

  function resolveThread(file: string, id: string, input: unknown) {
    const { resolved } = resolution.parse(input)
    const result = sql.run`
      UPDATE comments SET resolved = CASE WHEN ${Number(resolved)} = 1 THEN COALESCE(resolved, ${now()}) ELSE NULL END
      WHERE id = ${id} AND file_id = ${file} AND thread IS NULL
    `
    if (!result.changes) throw missing()
  }

  function guestKey(req: IncomingMessage, required: boolean) {
    const header = req.headers['x-guest-key']
    if (header === undefined && !required) return null
    if (typeof header !== 'string' || !/^[0-9a-f]{64}$/.test(header)) {
      throw new HttpError(400, 'Send a guest key with this request.')
    }
    return digest(header)
  }

  async function guest(req: IncomingMessage, path: string, seen: string | null) {
    const match = /^\/api\/share\/([A-Za-z0-9_-]{43})(?:\/(comments)(?:\/([0-9a-f-]{36}))?|\/assets\/([a-f0-9]{64}))?$/.exec(path)
    if (!match?.[1]) throw gone()
    const link = resolve(match[1])
    const [, , comments, id, asset] = match
    const method = req.method
    if (method === 'GET' && !comments && !asset) {
      take(['read:' + link.id, 300])
      const document = guestDocument(link)
      sql.run`UPDATE shares SET opened = ${now()} WHERE id = ${link.id} AND (opened IS NULL OR opened <= ${now() - 60_000})`
      return { json: { name: link.name, revision: link.revision, document, commenting: link.commenting }, image: undefined }
    }
    if (method === 'GET' && asset) {
      take(['read:' + link.id, 300])
      const cached = visibleAssets.get(link.file)
      const ids = cached?.revision === link.revision ? cached.ids : (guestDocument(link), visibleAssets.get(link.file)?.ids)
      const row = ids?.has(asset) ? sql.get`SELECT mime, data FROM assets WHERE id = ${asset}` : undefined
      if (typeof row?.mime !== 'string' || !(row.data instanceof Uint8Array)) throw new HttpError(404, 'Image not found.')
      return { json: undefined, image: { mime: row.mime, data: row.data } }
    }
    if (!comments) throw gone()
    const viewer = (author: string | null) => ({ role: 'guest' as const, author, commenting: link.commenting })
    if (method === 'GET' && !id) {
      take(['feed:' + link.id, 1200])
      return { json: feed(link.file, link, viewer(guestKey(req, false)), seen) }
    }
    if (method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') throw gone()
    if ((method === 'POST') === Boolean(id)) throw gone()
    take(['write:' + link.id, 20], ['write', 120])
    const input = await readJson(req, 8192)
    if (!link.commenting) throw new HttpError(403, 'Comments are turned off for this link.')
    const author = guestKey(req, method !== 'PATCH')
    if (method === 'POST') insert(link.file, link.id, 'guest', author, guestPost.parse(input))
    else if (method === 'PATCH' && id) resolveThread(link.file, id, input)
    else if (id) {
      empty.parse(input)
      const row = sql.get`
        SELECT author, (SELECT COUNT(*) FROM comments r WHERE r.thread = c.id) AS replies
        FROM comments c WHERE id = ${id} AND file_id = ${link.file}
      `
      if (!row) throw missing()
      if (row.author === null || row.author !== author) throw new HttpError(403, 'You can delete only your own comments.')
      if (Number(row.replies) > 0) throw new HttpError(409, 'This comment has replies.')
      sql.run`DELETE FROM comments WHERE id = ${id}`
    }
    return { json: feed(link.file, link, viewer(author)) }
  }

  const owner: Viewer = { role: 'owner' }

  function read(path: string, seen: string | null) {
    if (path === '/api/comments') {
      const rows = sql.all`
        SELECT file_id, COUNT(*) AS n FROM comments WHERE thread IS NULL AND resolved IS NULL GROUP BY file_id
      `
      return { open: Object.fromEntries(rows.map(row => [String(row.file_id), Number(row.n)])) }
    }
    const match = /^\/api\/files\/([0-9a-f-]+)\/(shares|comments)$/.exec(path)
    if (!match?.[1]) return
    const file = match[1]
    const info = storedFile(file)
    if (match[2] === 'comments') return feed(file, info, owner, seen)
    const rows = sql.all`SELECT id, label, commenting, created, opened FROM shares WHERE file_id = ${file} ORDER BY created, rowid`
    return { shares: rows.map(shareInfo) }
  }

  function write(method: string, path: string, input: unknown) {
    const files = /^\/api\/files\/([0-9a-f-]+)\/(shares|comments)$/.exec(path)
    if (method === 'POST' && files?.[1] && files[2] === 'shares') {
      const body = newShare.parse(input)
      const token = randomBytes(32).toString('base64url')
      const row = sql.get`
        INSERT INTO shares(id, file_id, digest, label, commenting, created)
        SELECT ${randomUUID()}, id, ${digest(token)}, ${body.label ?? ''}, ${Number(body.commenting ?? true)}, ${now()}
        FROM files WHERE id = ${files[1]} AND trashed = 0
          AND (SELECT COUNT(*) FROM shares WHERE file_id = ${files[1]}) < ${maxShares}
        RETURNING id, label, commenting, created, opened
      `
      if (!row) {
        storedFile(files[1])
        throw new HttpError(409, sql.get`SELECT 1 FROM files WHERE id = ${files[1]} AND trashed = 1`
          ? 'Restore this file before sharing it.' : `A file can have at most ${maxShares} links. Revoke one first.`)
      }
      return { share: shareInfo(row), token }
    }
    if (method === 'POST' && files?.[1] && files[2] === 'comments') {
      const file = files[1]
      const info = storedFile(file)
      insert(file, null, 'owner', null, ownerPost.parse(input))
      return feed(file, info, owner)
    }
    const share = /^\/api\/shares\/([0-9a-f-]{36})$/.exec(path)?.[1]
    if (share && method === 'PATCH') {
      const body = changeShare.parse(input)
      const commenting = body.commenting === undefined ? null : Number(body.commenting)
      return shareInfo(sql.get`
        UPDATE shares SET label = COALESCE(${body.label ?? null}, label), commenting = COALESCE(${commenting}, commenting)
        WHERE id = ${share} RETURNING id, label, commenting, created, opened
      `)
    }
    if (share && method === 'DELETE') {
      empty.parse(input)
      if (!sql.run`DELETE FROM shares WHERE id = ${share}`.changes) throw new HttpError(404, 'Link not found.')
      return {}
    }
    const id = /^\/api\/comments\/([0-9a-f-]{36})$/.exec(path)?.[1]
    if (!id || (method !== 'PATCH' && method !== 'DELETE')) return
    const row = sql.get`SELECT file_id FROM comments WHERE id = ${id}`
    if (typeof row?.file_id !== 'string') throw missing()
    const file = row.file_id
    if (method === 'PATCH') resolveThread(file, id, input)
    else {
      empty.parse(input)
      sql.run`DELETE FROM comments WHERE id = ${id}`
    }
    return feed(file, storedFile(file), owner)
  }

  return { guest, read, write }
}
