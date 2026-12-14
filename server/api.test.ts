import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { z } from 'zod'
import { createApp } from './app.ts'

const document = { version: 1, layers: [] }
const password = randomUUID()
const fileInfo = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  updated: z.int(),
  trashed: z.boolean(),
  revision: z.int(),
})

async function fixture(t: TestContext, snapshot?: Buffer) {
  const root = mkdtempSync(join(tmpdir(), 'chitra-'))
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

  async function api(path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') {
    const init: RequestInit = { method, headers: { cookie, origin, 'Content-Type': 'application/json' } }
    if (body !== undefined) init.body = JSON.stringify(body)
    const response = await fetch(origin + '/api' + path, init)
    const result: unknown = await response.json()
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(result)}`)
    if (!response.ok) z.strictObject({ error: z.string() }).parse(result)
    const set = response.headers.get('set-cookie')
    if (set) {
      assert.match(set, /HttpOnly/)
      assert.match(set, /SameSite=Strict/)
      cookie = set.split(';')[0] ?? ''
    }
    return result
  }

  async function setup() {
    assert.deepEqual(await api('/setup', { password }), {})
  }

  return { api, setup, origin, backup, cookie: () => cookie, advance(ms: number) { clock += ms } }
}

test('a live snapshot preserves designs and passwords without restoring old sessions or locks', async t => {
  const live = await fixture(t)
  await live.setup()
  const file = fileInfo.parse(await live.api('/files', { name: 'Saved', document }))
  const open = `/files/${file.id}/open`
  await live.api(open, { writer: randomUUID() })
  const restored = await fixture(t, live.backup())
  const response = await fetch(restored.origin + '/api/files', { headers: { cookie: live.cookie() } })
  assert.equal(response.status, 401)
  await restored.api('/login', { password })
  const result = await restored.api(open, { writer: randomUUID() })
  assert.deepEqual(result, { file, document, writable: true })
  assert.deepEqual(await live.api('/files'), { files: [file] })
})

test('only the owner can read files or images, and logout revokes the cookie', async t => {
  const { api, origin, cookie, setup, advance } = await fixture(t)
  const session = await fetch(origin + '/api/session')
  assert.deepEqual(await session.json(), { configured: false, authenticated: false })
  assert.equal(await (await fetch(origin + '/')).text(), 'Editor')
  await api('/files', undefined, 401)
  await api(`/assets/${'a'.repeat(64)}`, undefined, 401)
  await api('/setup', { password: 'short' }, 400)
  await setup()
  const first = cookie()
  await api('/setup', { password: randomUUID() }, 409)
  assert.deepEqual(await api('/session'), { configured: true, authenticated: true })
  assert.deepEqual(await api('/logout', {}), {})
  const revoked = await fetch(origin + '/api/files', { headers: { cookie: first } })
  assert.equal(revoked.status, 401)
  assert.deepEqual(await api('/session'), { configured: true, authenticated: false })
  await api('/login', { password: randomUUID() }, 401)
  assert.deepEqual(await api('/login', { password }), {})
  assert.notEqual(first, cookie())
  assert.deepEqual(await api('/files'), { files: [] })
  advance(31 * 86400 * 1000)
  await api('/files', undefined, 401)
})

test('checks Host and Origin before setup, including Vite and HTTPS proxy requests', async t => {
  const { origin, api } = await fixture(t)
  async function post(host: string, from?: string, type = 'application/json') {
    const headers: Record<string, string> = { host, 'Content-Type': type }
    if (from !== undefined) headers.origin = from
    const req = request(origin + '/api/setup', { headers, method: 'POST' })
    req.end(JSON.stringify({ password }))
    const [res] = await once(req, 'response')
    res.resume()
    return res.statusCode
  }
  assert.equal(await post('attacker.test', 'http://attacker.test'), 403)
  assert.equal(await post('localhost:5173', 'http://attacker.test'), 403)
  assert.equal(await post('localhost:5173'), 403)
  assert.equal(await post('localhost:5173', 'null'), 403)
  assert.equal(await post('editor.example', 'https://editor.example'), 403)
  assert.equal(await post('localhost:4173', 'http://localhost:4173', 'text/plain'), 415)
  assert.equal(await post('localhost:5173', 'http://localhost:5173'), 200)
  assert.deepEqual(await api('/session'), { configured: true, authenticated: false })
})

test('simultaneous tabs, stale saves, lease renewal, expiry and delayed close', async t => {
  const { api, advance, setup } = await fixture(t)
  await setup()
  const file = fileInfo.parse(await api('/files', { name: 'Draft', document }))
  const path = '/files/' + file.id
  const writers = [randomUUID(), randomUUID()]
  const tabs = await Promise.all(writers.map(writer => api(path + '/open', { writer })))
  const flags = tabs.map(tab => z.object({ writable: z.boolean() }).parse(tab).writable)
  assert.equal(flags.filter(Boolean).length, 1)
  const first = writers[flags.indexOf(true)]
  const next = writers[flags.indexOf(false)]
  const save = { document, writer: first, revision: file.revision }
  await api(path, { ...save, writer: next }, 409, 'PUT')
  await api(path + '/renew', { writer: next }, 409)
  await api(path + '/close', { writer: next })
  const saved = fileInfo.parse(await api(path, save, 200, 'PUT'))
  assert.equal(saved.revision, file.revision + 1)
  await api(path, save, 409, 'PUT')
  advance(30_000)
  await api(path + '/renew', { writer: first })
  advance(34_999)
  assert.deepEqual(await api(path + '/open', { writer: next }), { file: saved, document, writable: false })
  advance(1)
  await api(path + '/renew', { writer: first }, 409)
  await api(path, { ...save, revision: saved.revision }, 409, 'PUT')
  assert.deepEqual(await api(path + '/open', { writer: next }), { file: saved, document, writable: true })
  await api(path + '/close', { writer: first })
  await api(path + '/renew', { writer: next })
  await api(path + '/close', { writer: next })
  assert.deepEqual(await api(path + '/open', { writer: first }), { file: saved, document, writable: true })
})

test('metadata edits preserve revision, copy is independent, trash revokes the lease', async t => {
  const { api, setup } = await fixture(t)
  await setup()
  await api('/files', { name: 'Invalid', document: { version: 2, layers: [] } }, 400)
  await api('/files', { name: '   ', document }, 400)
  const file = fileInfo.parse(await api('/files', { name: 'Draft', document }))
  const path = '/files/' + file.id
  const writer = randomUUID()
  const save = { writer, revision: file.revision, document }
  await api(path + '/open', { writer })
  const renamed = fileInfo.parse(await api(path, { name: 'Final' }, 200, 'PATCH'))
  assert.equal(renamed.name, 'Final')
  assert.equal(renamed.revision, file.revision)
  const copy = fileInfo.parse(await api(path + '/copy', { name: 'Second' }))
  assert.notEqual(file.id, copy.id)
  const trashed = fileInfo.parse(await api(path, { trashed: true }, 200, 'PATCH'))
  assert(trashed.trashed)
  assert.deepEqual(await api('/files'), { files: [copy, trashed] })
  await api(path, save, 409, 'PUT')
  await api(path + '/open', { writer }, 409)
  await api(path, { trashed: false }, 200, 'PATCH')
  await api(path, save, 409, 'PUT')
  assert.deepEqual(await api(`/files/${copy.id}/open`, { writer }), { file: copy, document, writable: true })
})

test('image IDs address exact bytes, and uploads enforce type, size, decoding and area', async t => {
  const { origin, cookie, setup } = await fixture(t)
  await setup()
  const url = origin + '/api/assets'
  const upload = (data: Buffer, mime: string) => fetch(url, {
    method: 'POST',
    headers: { cookie: cookie(), origin, 'Content-Type': mime },
    body: new Uint8Array(data),
  })
  function image(width: number, height: number) {
    return sharp({ create: { width, height, channels: 3, background: 'orange' } })
  }
  for (const format of ['png', 'webp', 'jpeg'] as const) {
    const mime = `image/${format}`
    const bytes = await image(8, 8).toFormat(format).toBuffer()
    const id = createHash('sha256').update(bytes).digest('hex')
    assert.deepEqual(await (await upload(bytes, mime)).json(), { id })
    assert.deepEqual(await (await upload(bytes, mime)).json(), { id })
    const response = await fetch(url + '/' + id, { headers: { cookie: cookie() } })
    assert.equal(response.headers.get('Content-Type'), mime)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes)
    assert.equal((await fetch(url + '/' + id)).status, 401)
  }
  const png = await image(8, 8).png().toBuffer()
  assert.equal((await upload(png, 'image/jpeg')).status, 400)
  assert.equal((await upload(png, 'image/svg+xml')).status, 415)
  assert.equal((await upload(png.subarray(0, 40), 'image/png')).status, 400)
  assert.equal((await upload(Buffer.alloc(8 * 1024 * 1024 + 1), 'image/png')).status, 413)
  const large = await image(4001, 4000).png().toBuffer()
  assert.equal((await upload(large, 'image/png')).status, 400)
})
