import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join } from 'node:path'
import { z } from 'zod'
import { readAsset } from './assets.ts'
import { createAuth } from './auth.ts'
import { openDatabase } from './database.ts'
import { fileApi } from './files.ts'
import { HttpError, readBody, readJson } from './http.ts'
import { oauth, OAuthError } from './oauth.ts'
import { liveEditors } from './live.ts'
import { handleMcp } from './mcp.ts'
import { closeRenderer } from './render.ts'
import { shareApi } from './share.ts'

type Options = {
  dataDir: string
  distDir: string
  appOrigin?: string | undefined
  dockerLoopback?: boolean
  now?: () => number
}

const media = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
}))

async function serveStatic(res: ServerResponse, root: string, path: string) {
  const notFound = new HttpError(404, 'Not found.')
  if (!/^\/[\w./-]*$/.test(path) || path.includes('..')) throw notFound
  const file = extname(path) ? path : 'index.html'
  const mime = media.get(extname(file))
  if (!mime) throw notFound
  try {
    const bytes = await readFile(join(root, file))
    res.writeHead(200, { 'Content-Type': mime }).end(bytes)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') throw notFound
    throw error
  }
}

function json(res: ServerResponse, body: unknown, status = 200) {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(data)
}

const machinePaths = new Set(['/mcp', '/oauth/token', '/oauth/register'])

function checkOrigin(req: IncomingMessage, options: Options) {
  const host = req.headers.host
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)$/.exec(host ?? '')
  const secure = options.appOrigin === `https://${host}`
  if (!secure && (!local || ![req.socket.localPort, 5173, 4173].includes(Number(local[1])))) {
    throw new HttpError(403, 'Host not allowed.')
  }
  const origin = secure ? `https://${host}` : `http://${host}`
  const read = req.method === 'GET' || req.method === 'HEAD'
  const agent = machinePaths.has(req.url?.split('?')[0] ?? '') && req.headers.origin === undefined
  if (!agent && (!read || req.headers.origin !== undefined) && req.headers.origin !== origin) {
    throw new HttpError(403, 'Origin not allowed.')
  }
  const peer = req.socket.remoteAddress
  const loopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1'
  const localSetup = !secure && (loopback || options.dockerLoopback) &&
    !req.headers.forwarded && !req.headers['x-forwarded-for']
  return { secure, localSetup, origin }
}

export function createApp(options: Options) {
  if (options.appOrigin) {
    const url = new URL(options.appOrigin)
    if (url.protocol !== 'https:' || url.origin !== options.appOrigin) {
      throw new Error('APP_ORIGIN must be an HTTPS origin without a trailing slash.')
    }
  }
  const db = openDatabase(options.dataDir)
  const sql = db.createTagStore()
  const now = options.now ?? Date.now
  const auth = createAuth(sql, now)
  const files = fileApi(sql, now)
  const connections = oauth(sql, now)
  const live = liveEditors(sql, now)
  const shares = shareApi(sql, now)

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const { secure, localSetup, origin } = checkOrigin(req, options)
    const method = req.method ?? ''
    const path = req.url?.split('?')[0] ?? ''
    const seen = new URL(req.url ?? '/', 'http://app').searchParams.get('seen')
    if (path === '/mcp') {
      const header = req.headers.authorization
      const agent = connections.authenticate(origin, header)
      if (!agent) {
        res.setHeader('WWW-Authenticate', connections.challenge(origin, header !== undefined))
        return json(res, { error: header ? 'invalid_token' : 'unauthorized' }, 401)
      }
      return handleMcp(req, res, {
        sql, files, now, live, origin, distDir: options.distDir, editable: agent.editable,
        authorized: () => !!sql.get`SELECT 1 FROM oauth_grants WHERE id = ${agent.id}`,
      })
    }
    if (path.startsWith('/.well-known/') && (method === 'GET' || method === 'HEAD')) {
      const document = connections.metadata(origin, path)
      if (!document) throw new HttpError(404, 'Not found.')
      return json(res, document)
    }
    if (path === '/oauth/register' && method === 'POST') {
      return json(res, connections.register(await readJson(req, 16_384)), 201)
    }
    if (path === '/oauth/token' && method === 'POST') {
      if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw new OAuthError('invalid_request')
      const body = new TextDecoder().decode(await readBody(req, 16_384))
      return json(res, connections.token(origin, body, req.headers.authorization))
    }
    if (path !== '/api' && !path.startsWith('/api/')) {
      if (method === 'GET' || method === 'HEAD') return serveStatic(res, options.distDir, path)
      throw new HttpError(404, 'Not found.')
    }
    if (path === '/api/session' && method === 'GET') {
      const configured = Boolean(sql.get`SELECT 1 FROM account`)
      return json(res, { configured, authenticated: Boolean(auth.session(req)) })
    }
    if (method === 'POST' && (path === '/api/setup' || path === '/api/login')) {
      const setup = path === '/api/setup'
      if (setup && !localSetup) throw new HttpError(403, 'Set the password on localhost.')
      return json(res, await auth.authenticate(req, res, setup, secure))
    }
    if (path.startsWith('/api/share/')) {
      const reply = await shares.guest(req, path, seen)
      if (reply.image) return res.writeHead(200, { 'Content-Type': reply.image.mime }).end(reply.image.data)
      return json(res, reply.json)
    }

    const session = auth.session(req)
    if (!session) throw new HttpError(401, 'Sign in first.')
    if (method === 'GET') {
      if (path === '/api/connections') return json(res, connections.manage(method))
      if (path === '/api/files') return json(res, files.list())
      const shared = shares.read(path, seen)
      if (shared) return json(res, shared)
      const id = /^\/api\/assets\/([a-f0-9]{64})$/.exec(path)?.[1]
      if (id) {
        const asset = sql.get`SELECT mime, data FROM assets WHERE id = ${id}`
        if (typeof asset?.mime !== 'string' || !(asset.data instanceof Uint8Array)) {
          throw new HttpError(404, 'Image not found.')
        }
        res.writeHead(200, { 'Content-Type': asset.mime }).end(asset.data)
        return
      }
      throw new HttpError(404, 'Unknown endpoint.')
    }

    if (method === 'POST' && path === '/api/assets') {
      const { id, mime, data } = await readAsset(req)
      if (auth.session(req) !== session) throw new HttpError(401, 'Sign in first.')
      sql.run`INSERT OR IGNORE INTO assets VALUES (${id}, ${mime}, ${data})`
      return json(res, { id })
    }
    const input = await readJson(req, 8 * 1024 * 1024)
    if (auth.session(req) !== session) throw new HttpError(401, 'Sign in first.')
    if (path === '/api/connections') return json(res, connections.manage(method, input))
    if (method === 'POST' && path === '/api/oauth/request') return json(res, connections.request(origin, input))
    if (method === 'POST' && path === '/api/oauth/approve') return json(res, connections.approve(origin, input))
    const editor = /^\/api\/files\/([a-f0-9-]+)\/sync$/.exec(path)
    if (method === 'POST' && editor?.[1]) return json(res, live.sync(editor[1], session, input))
    if (method === 'POST' && path === '/api/logout') {
      z.strictObject({}).parse(input)
      return json(res, auth.logout(res, session, secure))
    }
    const shared = shares.write(method, path, input)
    if (shared) return json(res, shared)
    return json(res, files.write(method, path, session, input))
  }

  const server = createServer({ requestTimeout: 30_000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' data:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    handle(req, res).catch(error => {
      req.resume()
      if (res.headersSent) return res.end()
      if (error instanceof HttpError) return json(res, { error: error.message }, error.status)
      if (error instanceof OAuthError) return json(res, { error: error.code }, error.status)
      if (error instanceof z.ZodError) return json(res, { error: 'Invalid request.' }, 400)
      process.stderr.write(`Request failed: ${error instanceof Error ? error.name : 'Unknown error'}\n`)
      json(res, { error: 'Server error.' }, 500)
    })
  })
  server.once('close', () => {
    db.close()
    void closeRenderer()
  })
  return server
}
