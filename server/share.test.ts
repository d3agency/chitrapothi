import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { z } from 'zod'
import { formatVersion, newFrame, newImage, newText, type Design } from '../src/model.ts'
import { createApp } from './app.ts'

const password = randomUUID()
const share = z.strictObject({ id: z.uuid(), label: z.string(), commenting: z.boolean(), created: z.int(), opened: z.int().nullable() })
const created = z.strictObject({ share, token: z.string().regex(/^[\w-]{43}$/) })
const comment = z.strictObject({
  id: z.uuid(), role: z.enum(['owner', 'guest']), name: z.string(), body: z.string(), created: z.int(),
  mine: z.boolean(), email: z.string().optional(),
})
const thread = comment.extend({
  anchor: z.strictObject({ layer: z.uuid().nullable(), fx: z.number(), fy: z.number(), x: z.number(), y: z.number() }),
  resolved: z.int().nullable(), replies: z.array(comment), link: z.string().nullable().optional(),
})
const feed = z.strictObject({ etag: z.string().regex(/^[0-9a-f]{16}$/), name: z.string(), revision: z.int(), commenting: z.boolean(), threads: z.array(thread) })
const guestFeed = feed.extend({ threads: z.array(thread.omit({ link: true }).extend({ replies: z.array(comment.omit({ email: true })) }).strict()) })
const fileId = z.object({ id: z.uuid() })
const key = () => randomBytes(32).toString('hex')

async function fixture(t: TestContext, snapshot?: Buffer) {
  const root = mkdtempSync(join(tmpdir(), 'chitra-share-'))
  const dataDir = join(root, 'data')
  const script = fileURLToPath(new URL('./snapshot.ts', import.meta.url))
  const env = { ...process.env, DATA_DIR: dataDir }
  if (snapshot) execFileSync(process.execPath, [script, 'restore'], { env, input: snapshot })
  const backup = () => execFileSync(process.execPath, [script, 'backup'], { env })
  let clock = Date.now()
  const server = createApp({ dataDir, distDir: root, now: () => clock, appOrigin: 'https://editor.example' })
  t.after(async () => {
    server.close()
    await once(server, 'close')
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(join(root, 'index.html'), 'Editor')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  let cookie = ''

  async function call(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; cookie?: boolean }) {
    const method = init.method ?? (init.body === undefined ? 'GET' : 'POST')
    const headers: Record<string, string> = { origin, 'Content-Type': 'application/json', ...init.headers }
    if (init.cookie !== false && cookie) headers.cookie = cookie
    const response = await fetch(origin + '/api' + path, {
      method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
    const set = response.headers.get('set-cookie')
    if (set) cookie = set.split(';')[0] ?? ''
    return response
  }

  async function api(path: string, body?: unknown, status = 200, method?: string) {
    const response = await call(path, { body, method })
    const result: unknown = await response.json()
    assert.equal(response.status, status, `${method ?? ''} ${path}: ${JSON.stringify(result)}`)
    return result
  }

  async function guest(token: string, path: string, options: { body?: unknown; method?: string; key?: string; status?: number } = {}) {
    const headers: Record<string, string> = options.key ? { 'X-Guest-Key': options.key } : {}
    const response = await call(`/share/${token}${path}`, { body: options.body, method: options.method, headers, cookie: false })
    const result: unknown = await response.json()
    assert.equal(response.status, options.status ?? 200, `${options.method ?? ''} ${path}: ${JSON.stringify(result)}`)
    if (!response.ok) z.strictObject({ error: z.string() }).parse(result)
    return result
  }

  function database() {
    return new DatabaseSync(join(dataDir, 'chitra.sqlite'))
  }

  async function upload(color: string) {
    const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: color } }).png().toBuffer()
    const response = await fetch(origin + '/api/assets', {
      method: 'POST', headers: { cookie, origin, 'Content-Type': 'image/png' }, body: new Uint8Array(bytes),
    })
    assert.equal(response.status, 200)
    return createHash('sha256').update(bytes).digest('hex')
  }

  if (!snapshot) await api('/setup', { password })
  return { api, guest, call, origin, backup, database, upload, cookie: () => cookie, advance(ms: number) { clock += ms } }
}

function design(images: { visible?: string; hidden?: string } = {}) {
  const board = newFrame('Board')
  const title = newText('Plan')
  const secret = newText('Secret draft')
  secret.hidden = true
  const hiddenBoard = newFrame('Hidden board')
  hiddenBoard.hidden = true
  hiddenBoard.children.push(newText('Inside hidden'))
  board.children.push(title, secret)
  if (images.visible) board.children.push(newImage(images.visible))
  if (images.hidden) {
    const picture = newImage(images.hidden)
    picture.hidden = true
    board.children.push(picture)
  }
  const document: Design = { version: formatVersion, layers: [board, hiddenBoard] }
  return { document, board, title, secret, hiddenBoard }
}

async function sharedFile(app: Awaited<ReturnType<typeof fixture>>, images?: Parameters<typeof design>[0], name = 'Pricing') {
  const parts = design(images)
  const { id } = fileId.parse(await app.api('/files', { name, document: parts.document }))
  const link = created.parse(await app.api(`/files/${id}/shares`, { label: 'Acme, Priya' }))
  return { ...parts, id, ...link }
}

const anchor = (layer: string | null = null) => ({ layer, fx: .5, fy: .25, x: 120, y: 40 })

test('a link token is returned once and only its digest is stored', async t => {
  const app = await fixture(t)
  const { id, token, share: info } = await sharedFile(app)
  assert.equal(info.label, 'Acme, Priya')
  assert.equal(info.commenting, true)
  assert.equal(info.opened, null)
  const listed = z.strictObject({ shares: z.array(share) }).parse(await app.api(`/files/${id}/shares`))
  assert.deepEqual(listed.shares, [info])
  assert(!JSON.stringify(listed).includes(token))
  using db = app.database()
  const rows = db.prepare('SELECT * FROM shares').all()
  assert.equal(rows.length, 1)
  for (const value of Object.values(rows[0] ?? {})) assert.notEqual(value, token)
  assert.equal(rows[0]?.digest, createHash('sha256').update(token).digest('hex'))
})

test('a guest without a cookie reads the shared file without hidden layers, and dead links share one 404', async t => {
  const app = await fixture(t)
  const { id, token, board, title, secret, hiddenBoard, share: info } = await sharedFile(app)
  const read = z.object({ name: z.string(), revision: z.int(), document: z.unknown(), commenting: z.boolean() })
  const opened = read.parse(await app.guest(token, ''))
  assert.equal(opened.name, 'Pricing')
  assert.equal(opened.commenting, true)
  const text = JSON.stringify(opened.document)
  assert(text.includes(board.id) && text.includes(title.id))
  assert(!text.includes(secret.id) && !text.includes(hiddenBoard.id) && !text.includes('Secret draft') && !text.includes('Inside hidden'))
  const listed = z.object({ shares: z.array(share) }).parse(await app.api(`/files/${id}/shares`))
  assert.equal(typeof listed.shares[0]?.opened, 'number')

  const unavailable = { error: 'This link is not available.' }
  assert.deepEqual(await app.guest('x'.repeat(43), '', { status: 404 }), unavailable)
  assert.deepEqual(await app.guest('short', '', { status: 404 }), unavailable)
  await app.api(`/files/${id}`, { trashed: true }, 200, 'PATCH')
  assert.deepEqual(await app.guest(token, '', { status: 404 }), unavailable)
  assert.deepEqual(await app.guest(token, '/comments', { status: 404 }), unavailable)
  await app.api(`/files/${id}`, { trashed: false }, 200, 'PATCH')
  read.parse(await app.guest(token, ''))
  assert.deepEqual(await app.api(`/shares/${info.id}`, {}, 200, 'DELETE'), {})
  assert.deepEqual(await app.guest(token, '', { status: 404 }), unavailable)
  const response = await app.call(`/share/${token}`, { cookie: false })
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
})

test('a share token grants nothing on owner routes', async t => {
  const app = await fixture(t)
  const image = await app.upload('orange')
  const { id, token } = await sharedFile(app, { visible: image })
  for (const path of ['/files', `/files/${id}/comments`, `/files/${id}/shares`, `/assets/${image}`, '/comments']) {
    const attempts: Record<string, string>[] = [{}, { Authorization: `Bearer ${token}` }, { cookie: `chitra=${token}` }]
    for (const headers of attempts) {
      const response = await app.call(path, { cookie: false, headers })
      assert.equal(response.status, 401, path)
    }
  }
  const write = await app.call(`/files/${id}/shares`, { cookie: false, body: {} })
  assert.equal(write.status, 401)
})

test('the guest asset route serves only images on visible layers of the shared file', async t => {
  const app = await fixture(t)
  const [shown, hidden, other] = await Promise.all(['orange', 'teal', 'purple'].map(color => app.upload(color)))
  assert(shown && hidden && other)
  const { token } = await sharedFile(app, { visible: shown, hidden })
  await sharedFile(app, { visible: other }, 'Other')
  const response = await app.call(`/share/${token}/assets/${shown}`, { cookie: false })
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'image/png')
  assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), shown)
  for (const id of [hidden, other, 'a'.repeat(64)]) {
    assert.equal((await app.call(`/share/${token}/assets/${id}`, { cookie: false })).status, 404)
  }
})

test('guests and the owner comment and reply; emails reach only the owner and mine follows the guest key', async t => {
  const app = await fixture(t)
  const { id, token, title } = await sharedFile(app)
  const priya = key()
  const after = guestFeed.parse(await app.guest(token, '/comments', {
    key: priya, body: { name: 'Priya', email: 'priya@acme.example', body: 'Make this bigger', anchor: anchor(title.id) },
  }))
  const first = after.threads[0]
  assert(first)
  assert.deepEqual({ ...first, id: '', created: 0 }, {
    id: '', created: 0, role: 'guest', name: 'Priya', body: 'Make this bigger', mine: true,
    anchor: anchor(title.id), resolved: null, replies: [],
  })
  const owner = feed.parse(await app.api(`/files/${id}/comments`, { name: 'Dhruv', body: 'On it', thread: first.id }))
  assert.equal(owner.threads[0]?.email, 'priya@acme.example')
  assert.equal(owner.threads[0]?.link, 'Acme, Priya')
  assert.deepEqual(owner.threads[0]?.replies.map(reply => [reply.role, reply.name, reply.body, reply.mine]), [['owner', 'Dhruv', 'On it', true]])
  await app.guest(token, '/comments', { key: priya, body: { name: 'Priya', body: 'Thanks', thread: first.id } })
  const mine = guestFeed.parse(await app.guest(token, '/comments', { key: priya }))
  assert.deepEqual(mine.threads[0]?.replies.map(reply => reply.mine), [false, true])
  assert(!JSON.stringify(mine).includes('acme.example'))
  const stranger = guestFeed.parse(await app.guest(token, '/comments', { key: key() }))
  assert.equal(stranger.threads[0]?.mine, false)
  const anonymous = guestFeed.parse(await app.guest(token, '/comments'))
  assert.equal(anonymous.threads[0]?.mine, false)
  const owned = feed.parse(await app.api(`/files/${id}/comments`))
  assert(owned.threads.every(item => item.mine && item.replies.every(reply => reply.mine)))
  using db = app.database()
  assert.deepEqual(db.prepare('SELECT role, author FROM comments ORDER BY created, rowid').all().map(row => [row.role, row.author]), [
    ['guest', createHash('sha256').update(priya).digest('hex')], ['owner', null], ['guest', createHash('sha256').update(priya).digest('hex')],
  ])
  const counts = await app.api('/comments')
  assert.deepEqual(counts, { open: { [id]: 1 } })
  await app.guest(token, '/comments', { body: { name: 'Priya', body: 'No key', anchor: anchor() }, status: 400 })
  await app.guest(token, '/comments', { key: priya, body: { name: 'Dhruv', role: 'owner', body: 'Fake', anchor: anchor() }, status: 400 })
})

test('only the author or the owner deletes a comment, and threads with replies stay', async t => {
  const app = await fixture(t)
  const { id, token } = await sharedFile(app)
  const priya = key()
  const sam = key()
  const post = async (who: string, body: object) => guestFeed.parse(await app.guest(token, '/comments', { key: who, body: { name: 'Guest', ...body } }))
  const first = (await post(priya, { body: 'One', anchor: anchor() })).threads[0]
  assert(first)
  const reply = (await post(sam, { body: 'Reply', thread: first.id })).threads[0]?.replies[0]
  assert(reply)
  await app.guest(token, `/comments/${reply.id}`, { method: 'DELETE', body: {}, key: priya, status: 403 })
  await app.guest(token, `/comments/${first.id}`, { method: 'DELETE', body: {}, key: priya, status: 409 })
  await app.guest(token, `/comments/${first.id}`, { method: 'DELETE', body: {}, status: 400 })
  const removed = guestFeed.parse(await app.guest(token, `/comments/${reply.id}`, { method: 'DELETE', body: {}, key: sam }))
  assert.equal(removed.threads[0]?.replies.length, 0)
  await post(sam, { body: 'Again', thread: first.id })
  const lone = (await post(sam, { body: 'Lone', anchor: anchor() })).threads[1]
  assert(lone)
  assert.equal(guestFeed.parse(await app.guest(token, `/comments/${lone.id}`, { method: 'DELETE', body: {}, key: sam })).threads.length, 1)
  const cleared = feed.parse(await app.api(`/comments/${first.id}`, {}, 200, 'DELETE'))
  assert.deepEqual(cleared.threads, [])
  using db = app.database()
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM comments WHERE file_id = ?').get(id)?.n, 0)
  await app.api(`/comments/${first.id}`, {}, 404, 'DELETE')
})

test('guests and the owner resolve and reopen threads, and a reply reopens', async t => {
  const app = await fixture(t)
  const { id, token, title } = await sharedFile(app)
  const priya = key()
  const first = guestFeed.parse(await app.guest(token, '/comments', { key: priya, body: { name: 'Priya', body: 'Fix', anchor: anchor(title.id) } })).threads[0]
  assert(first)
  const path = `/comments/${first.id}`
  const byGuest = guestFeed.parse(await app.guest(token, path, { method: 'PATCH', body: { resolved: true } }))
  assert.equal(typeof byGuest.threads[0]?.resolved, 'number')
  assert.deepEqual(await app.api('/comments'), { open: {} })
  const reopened = feed.parse(await app.api(path, { resolved: false }, 200, 'PATCH'))
  assert.equal(reopened.threads[0]?.resolved, null)
  feed.parse(await app.api(path, { resolved: true }, 200, 'PATCH'))
  const replied = guestFeed.parse(await app.guest(token, '/comments', { key: priya, body: { name: 'Priya', body: 'Not yet', thread: first.id } }))
  assert.equal(replied.threads[0]?.resolved, null)
  const reply = replied.threads[0]?.replies[0]
  assert(reply)
  await app.guest(token, `/comments/${reply.id}`, { method: 'PATCH', body: { resolved: true }, status: 404 })
  await app.api(`/comments/${reply.id}`, { resolved: true }, 404, 'PATCH')
  assert.deepEqual(await app.api('/comments'), { open: { [id]: 1 } })
})

test('with comments off, guests see no threads and cannot write, and the owner still sees everything', async t => {
  const app = await fixture(t)
  const { id, token, share: info } = await sharedFile(app)
  const priya = key()
  const first = guestFeed.parse(await app.guest(token, '/comments', { key: priya, body: { name: 'Priya', body: 'Hi', anchor: anchor() } })).threads[0]
  assert(first)
  const off = share.parse(await app.api(`/shares/${info.id}`, { commenting: false }, 200, 'PATCH'))
  assert.equal(off.commenting, false)
  const view = guestFeed.parse(await app.guest(token, '/comments', { key: priya }))
  assert.deepEqual([view.commenting, view.threads], [false, []])
  assert.equal(z.object({ commenting: z.boolean() }).parse(await app.guest(token, '')).commenting, false)
  const blocked = { error: 'Comments are turned off for this link.' }
  assert.deepEqual(await app.guest(token, '/comments', { key: priya, body: { name: 'Priya', body: 'Hi', anchor: anchor() }, status: 403 }), blocked)
  assert.deepEqual(await app.guest(token, `/comments/${first.id}`, { method: 'PATCH', body: { resolved: true }, status: 403 }), blocked)
  assert.deepEqual(await app.guest(token, `/comments/${first.id}`, { method: 'DELETE', body: {}, key: priya, status: 403 }), blocked)
  const owner = feed.parse(await app.api(`/files/${id}/comments`))
  assert.equal(owner.threads.length, 1)
  assert.equal(owner.commenting, true)
  const renamed = share.parse(await app.api(`/shares/${info.id}`, { label: 'Acme' }, 200, 'PATCH'))
  assert.deepEqual([renamed.label, renamed.commenting], ['Acme', false])
  await app.api(`/shares/${info.id}`, {}, 400, 'PATCH')
})

test('comment input is validated, stored as plain text, and stripped of control characters', async t => {
  const app = await fixture(t)
  const { token, title } = await sharedFile(app)
  const other = await sharedFile(app, {}, 'Other')
  const priya = key()
  const post = (body: object, status = 200) => app.guest(token, '/comments', { key: priya, body: { name: 'Priya', ...body }, status })
  await post({ body: '   ', anchor: anchor() }, 400)
  await post({ body: 'x'.repeat(2001), anchor: anchor() }, 400)
  await post({ body: 'x'.repeat(2000), anchor: anchor() })
  await post({ body: 'Hi', anchor: { ...anchor(), fx: 1.5 } }, 400)
  await post({ body: 'Hi', anchor: { ...anchor(), x: 2e6 } }, 400)
  await post({ body: 'Hi', anchor: { ...anchor(), layer: 'not-a-uuid' } }, 400)
  await post({ name: ' ', body: 'Hi', anchor: anchor() }, 400)
  await post({ name: 'x'.repeat(41), body: 'Hi', anchor: anchor() }, 400)
  await post({ email: 'not an email', body: 'Hi', anchor: anchor() }, 400)
  const first = guestFeed.parse(await post({ body: 'Thread', anchor: anchor(title.id) })).threads[1]
  assert(first)
  await post({ body: 'Both', anchor: anchor(), thread: first.id }, 400)
  const reply = guestFeed.parse(await post({ body: 'Reply', thread: first.id })).threads[1]?.replies[0]
  assert(reply)
  await post({ body: 'Deep', thread: reply.id }, 404)
  const foreign = guestFeed.parse(await app.guest(other.token, '/comments', { key: priya, body: { name: 'P', body: 'Elsewhere', anchor: anchor() } })).threads[0]
  assert(foreign)
  await post({ body: 'Cross', thread: foreign.id }, 404)
  await app.guest(token, `/comments/${foreign.id}`, { method: 'PATCH', body: { resolved: true }, status: 404 })
  await app.guest(token, `/comments/${foreign.id}`, { method: 'DELETE', body: {}, key: priya, status: 404 })
  const script = '<script>alert(1)</script>'
  const stored = guestFeed.parse(await post({
    name: 'Pri\u0007ya\u202E \n Admin', body: script + '\u0000\u001b\n\tline two', anchor: anchor(),
  })).threads.at(-1)
  assert.equal(stored?.body, script + '\n\tline two')
  assert.equal(stored?.name, 'Priya Admin')
  await app.guest(token, '/comments', { key: priya, body: { name: 'P', body: 'x'.repeat(9000), anchor: anchor() }, status: 413 })
  await app.guest(token, '/comments', { key: 'ABC', body: { name: 'P', body: 'Hi', anchor: anchor() }, status: 400 })
})

test('guest writes are rate limited per link and in total, and a file caps its comments', async t => {
  const app = await fixture(t)
  const { id, token } = await sharedFile(app)
  const priya = key()
  const post = (status = 200, link = token) => app.guest(link, '/comments', { key: priya, body: { name: 'Priya', body: 'Hi', anchor: anchor() }, status })
  for (let i = 0; i < 20; i++) await post()
  assert.deepEqual(await post(429), { error: 'Too many requests. Try again in a minute.' })
  app.advance(60_000)
  await post()
  app.advance(60_000)
  const links = await Promise.all(Array.from({ length: 6 }, async () =>
    created.parse(await app.api(`/files/${id}/shares`, {})).token))
  for (const link of links.slice(0, 5)) for (let i = 0; i < 20; i++) await post(200, link)
  for (let i = 0; i < 20; i++) await post(200, token)
  await post(429, links[5])
  app.advance(60_000)

  using db = app.database()
  const insert = db.prepare("INSERT INTO comments(id, file_id, role, name, body, fx, fy, x, y, created) VALUES (?, ?, 'guest', 'Bulk', 'x', 0, 0, 0, 0, ?)")
  const existing = Number(db.prepare('SELECT COUNT(*) AS n FROM comments').get()?.n)
  for (let i = existing; i < 2000; i++) insert.run(randomUUID(), id, i)
  assert.deepEqual(await post(409), { error: 'This file has too many comments.' })
  await app.api(`/files/${id}/comments`, { name: 'Dhruv', body: 'Hi', anchor: anchor() }, 409)
  for (let i = 0; i < 13; i++) await app.api(`/files/${id}/shares`, {})
  await app.api(`/files/${id}/shares`, {}, 409)
})

test('guest writes from another origin are rejected', async t => {
  const app = await fixture(t)
  const { token } = await sharedFile(app)
  const body = { name: 'Mallory', body: 'Hi', anchor: anchor() }
  for (const origin of ['https://attacker.example', 'null']) {
    const response = await app.call(`/share/${token}/comments`, { cookie: false, body, headers: { origin, 'X-Guest-Key': key() } })
    assert.equal(response.status, 403)
  }
})

test('seen returns only the etag until a comment, rename, save or comments toggle changes the feed', async t => {
  const app = await fixture(t)
  const { id, token, document, share: info } = await sharedFile(app)
  const etag = async () => feed.parse(await app.guest(token, '/comments')).etag
  let seen = await etag()
  const unchanged = async () => assert.deepEqual(await app.guest(token, `/comments?seen=${seen}`), { etag: seen })
  const changed = async () => {
    const next = await etag()
    assert.notEqual(next, seen)
    seen = next
    await unchanged()
  }
  await unchanged()
  await app.guest(token, '/comments', { key: key(), body: { name: 'Priya', body: 'Hi', anchor: anchor() } })
  await changed()
  await app.api(`/files/${id}`, { name: 'Renamed' }, 200, 'PATCH')
  await changed()
  const writer = randomUUID()
  const opened = z.object({ file: z.object({ revision: z.int() }) }).parse(await app.api(`/files/${id}/open`, { writer }))
  await app.api(`/files/${id}`, { writer, revision: opened.file.revision, document }, 200, 'PUT')
  await changed()
  await app.api(`/shares/${info.id}`, { commenting: false }, 200, 'PATCH')
  await changed()
  const owner = feed.parse(await app.api(`/files/${id}/comments`))
  assert.deepEqual(await app.api(`/files/${id}/comments?seen=${owner.etag}`), { etag: owner.etag })
})

test('a backup keeps links and comments working after a restore', async t => {
  const live = await fixture(t)
  const { id, token } = await sharedFile(live)
  await live.guest(token, '/comments', { key: key(), body: { name: 'Priya', email: 'p@acme.example', body: 'Hi', anchor: anchor() } })
  const restored = await fixture(t, live.backup())
  await restored.api('/login', { password })
  const guestView = guestFeed.parse(await restored.guest(token, '/comments'))
  assert.equal(guestView.threads[0]?.body, 'Hi')
  const owner = feed.parse(await restored.api(`/files/${id}/comments`))
  assert.equal(owner.threads[0]?.email, 'p@acme.example')
  await restored.guest(token, '/comments', { key: key(), body: { name: 'Sam', body: 'After restore', anchor: anchor() } })
})
