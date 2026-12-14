import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { SQLTagStore } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from './http.ts'

export const scope = 'designs'
const codeLifetime = 5 * 60_000
const accessLifetime = 60 * 60_000
const grantLifetime = 30 * 24 * 60 * 60_000

type Origin = string
type Token = Record<string, unknown>

export class OAuthError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status = 400) {
    super(code)
    this.code = code
    this.status = status
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const secret = (prefix = '') => prefix + randomBytes(32).toString('base64url')
const resourceOf = (origin: Origin) => `${origin}/mcp`

function loopback(host: string) {
  return host === '127.0.0.1' || host === '[::1]' || host === 'localhost'
}

function validRedirect(uri: string) {
  const url = URL.parse(uri)
  return Boolean(url && !url.username && !url.password && !url.hash && !/[\s\\]/.test(uri) &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url.hostname))))
}

function registeredRedirect(uri: string, registered: string[]) {
  if (!validRedirect(uri)) return false
  if (registered.includes(uri)) return true
  const incoming = new URL(uri)
  if (incoming.protocol !== 'http:') return false
  incoming.port = ''
  return registered.some(value => {
    const url = new URL(value)
    url.port = ''
    return url.protocol === 'http:' && url.href === incoming.href
  })
}

function matches(value: string | null, origin: Origin) {
  return value === null || value.replace(/\/$/, '') === resourceOf(origin)
}

const registration = z.object({
  client_name: z.string().trim().min(1).max(120).optional(),
  redirect_uris: z.array(z.string().max(2048).refine(validRedirect)).min(1).max(20),
  token_endpoint_auth_method: z.enum(['none', 'client_secret_basic', 'client_secret_post']).default('client_secret_basic'),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
})

const authorization = z.object({
  client_id: z.string().min(1).max(200),
  redirect_uri: z.string().min(1).max(2048),
  response_type: z.string().max(40),
  code_challenge: z.string().regex(/^[\w-]{43}$/).optional(),
  code_challenge_method: z.string().max(10).optional(),
  resource: z.string().max(2048).optional(),
  scope: z.string().max(400).optional(),
  state: z.string().max(2048).optional(),
})

const consent = z.strictObject({
  query: z.string().max(12000),
  decision: z.enum(['allow', 'deny']).default('allow'),
  access: z.enum(['read', 'edit']).default('edit'),
})

export function oauth(sql: SQLTagStore, now: () => number) {
  let registrations: number[] = []

  function metadata(origin: Origin, path: string) {
    if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
      return {
        resource: resourceOf(origin), resource_name: 'Chitrapothi', authorization_servers: [origin],
        scopes_supported: [scope], bearer_methods_supported: ['header'],
      }
    }
    if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/oauth-authorization-server/mcp') {
      return {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        scopes_supported: [scope],
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        authorization_response_iss_parameter_supported: true,
      }
    }
  }

  function challenge(origin: Origin, invalid: boolean) {
    return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${scope}"${invalid ? ', error="invalid_token"' : ''}`
  }

  function prune() {
    const time = now()
    sql.run`DELETE FROM oauth_grants WHERE expires <= ${time}`
    sql.run`DELETE FROM oauth_clients WHERE created < ${time - 24 * 60 * 60_000}
      AND NOT EXISTS (SELECT 1 FROM oauth_grants WHERE client_id = oauth_clients.id)`
  }

  function register(input: unknown) {
    const time = now()
    registrations = registrations.filter(at => at > time - 60_000)
    if (registrations.length >= 20) throw new OAuthError('temporarily_unavailable', 429)
    const parsed = registration.safeParse(input)
    if (!parsed.success) {
      throw new OAuthError(parsed.error.issues.some(issue => issue.path[0] === 'redirect_uris') ? 'invalid_redirect_uri' : 'invalid_client_metadata')
    }
    prune()
    if (Number(sql.get`SELECT count(*) AS n FROM oauth_clients`?.n) >= 200) throw new OAuthError('temporarily_unavailable', 429)
    registrations.push(time)
    const { client_name: name = 'MCP client', redirect_uris: uris, token_endpoint_auth_method: method } = parsed.data
    const id = secret('chitra_client_')
    const key = method === 'none' ? undefined : secret()
    sql.run`INSERT INTO oauth_clients VALUES (${id}, ${name}, ${JSON.stringify(uris)}, ${method}, ${key ? digest(key) : null}, ${time})`
    return {
      client_id: id, client_name: name, redirect_uris: uris, token_endpoint_auth_method: method,
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      client_id_issued_at: Math.floor(time / 1000),
      ...(key && { client_secret: key, client_secret_expires_at: 0 }),
    }
  }

  function client(id: string) {
    const row = sql.get`SELECT id, name, redirect_uris, method, secret FROM oauth_clients WHERE id = ${id}`
    if (!row || typeof row.name !== 'string' || typeof row.redirect_uris !== 'string' || typeof row.method !== 'string') return
    return { id, name: row.name, redirects: z.array(z.string()).parse(JSON.parse(row.redirect_uris)), method: row.method, secret: row.secret }
  }

  function callback(origin: Origin, redirect: string, state: string | undefined, result: { code: string } | { error: string }) {
    const url = new URL(redirect)
    if ('code' in result) url.searchParams.set('code', result.code)
    else url.searchParams.set('error', result.error)
    if (state !== undefined) url.searchParams.set('state', state)
    url.searchParams.set('iss', origin)
    return url.href
  }

  function inspect(origin: Origin, query: string) {
    const params = new URLSearchParams(query)
    if (new Set(params.keys()).size !== params.size) throw new HttpError(400, 'The connection request repeats a parameter. Start again in your AI app.')
    const parsed = authorization.safeParse(Object.fromEntries(params))
    if (!parsed.success) throw new HttpError(400, 'The connection request is incomplete. Start again in your AI app.')
    const input = parsed.data
    const app = client(input.client_id)
    if (!app || !registeredRedirect(input.redirect_uri, app.redirects)) {
      throw new HttpError(400, 'Chitrapothi couldn’t verify where this app wants to return. Start again in your AI app.')
    }
    const error = input.response_type !== 'code' ? 'unsupported_response_type'
      : !matches(input.resource ?? null, origin) ? 'invalid_target'
      : !input.code_challenge || input.code_challenge_method !== 'S256' ? 'invalid_request'
      : undefined
    return { input, app, error }
  }

  function request(origin: Origin, input: unknown) {
    const { query } = consent.parse(input)
    const { input: params, app, error } = inspect(origin, query)
    if (error) return { redirect: callback(origin, params.redirect_uri, params.state, { error }) }
    return { client: app.name, host: new URL(params.redirect_uri).host }
  }

  function approve(origin: Origin, input: unknown) {
    const { query, decision, access } = consent.parse(input)
    const { input: params, app, error } = inspect(origin, query)
    const reply = (result: { code: string } | { error: string }) => ({ redirect: callback(origin, params.redirect_uri, params.state, result) })
    if (error || !params.code_challenge) return reply({ error: error ?? 'invalid_request' })
    if (decision === 'deny') return reply({ error: 'access_denied' })
    prune()
    const code = secret()
    const time = now()
    sql.run`INSERT INTO oauth_grants(id, client_id, access, resource, redirect_uri, challenge, code, expires, created)
      VALUES (${randomUUID()}, ${app.id}, ${access}, ${resourceOf(origin)}, ${params.redirect_uri}, ${params.code_challenge},
        ${digest(code)}, ${time + codeLifetime}, ${time})`
    return reply({ code })
  }

  function authenticateClient(form: URLSearchParams, header: string | undefined) {
    let id = form.get('client_id')
    let key = form.get('client_secret')
    let method = key === null ? 'none' : 'client_secret_post'
    if (header !== undefined) {
      const basic = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header)?.[1]
      if (!basic || key !== null) throw new OAuthError('invalid_client', 401)
      const decoded = Buffer.from(basic, 'base64').toString('utf8')
      const split = decoded.indexOf(':')
      if (split < 1) throw new OAuthError('invalid_client', 401)
      const decode = (value: string) => decodeURIComponent(value.replaceAll('+', ' '))
      try {
        const user = decode(decoded.slice(0, split))
        if (id !== null && id !== user) throw new OAuthError('invalid_client', 401)
        id = user
        key = decode(decoded.slice(split + 1))
        method = 'client_secret_basic'
      } catch {
        throw new OAuthError('invalid_client', 401)
      }
    }
    const app = id ? client(id) : undefined
    if (!app || app.method !== method) throw new OAuthError('invalid_client', 401)
    if (typeof app.secret === 'string') {
      const given = Buffer.from(digest(key ?? ''))
      if (!timingSafeEqual(given, Buffer.from(app.secret))) throw new OAuthError('invalid_client', 401)
    }
    return app
  }

  function issue(grant: string, access: string): Token {
    const token = secret('chitra_at_')
    const refresh = secret('chitra_rt_')
    const time = now()
    sql.run`UPDATE oauth_grants SET code = NULL, access_token = ${digest(token)}, access_expires = ${time + accessLifetime},
      refresh_token = ${digest(refresh)}, expires = ${time + grantLifetime} WHERE id = ${grant}`
    return { access_token: token, token_type: 'Bearer', expires_in: accessLifetime / 1000, refresh_token: refresh, scope, access }
  }

  function token(origin: Origin, body: string, header: string | undefined) {
    const form = new URLSearchParams(body)
    if (new Set(form.keys()).size !== form.size) throw new OAuthError('invalid_request')
    const app = authenticateClient(form, header)
    if (!matches(form.get('resource'), origin)) throw new OAuthError('invalid_target')
    const time = now()
    const grant = form.get('grant_type')
    if (grant === 'authorization_code') {
      const code = form.get('code')
      const verifier = form.get('code_verifier')
      if (!code || !verifier || !/^[\w.~-]{43,128}$/.test(verifier)) throw new OAuthError('invalid_request')
      const row = sql.get`SELECT id, access, redirect_uri, challenge FROM oauth_grants
        WHERE code = ${digest(code)} AND client_id = ${app.id} AND resource = ${resourceOf(origin)} AND expires > ${time}`
      const expected = createHash('sha256').update(verifier).digest('base64url')
      if (!row || typeof row.id !== 'string' || row.redirect_uri !== form.get('redirect_uri') || row.challenge !== expected) {
        if (typeof row?.id === 'string') sql.run`DELETE FROM oauth_grants WHERE id = ${row.id}`
        throw new OAuthError('invalid_grant')
      }
      const id = row.id
      sql.run`DELETE FROM oauth_grants WHERE client_id = ${app.id} AND id != ${id}`
      return issue(id, String(row.access))
    }
    if (grant === 'refresh_token') {
      const refresh = form.get('refresh_token')
      if (!refresh) throw new OAuthError('invalid_request')
      const row = sql.get`SELECT id, access FROM oauth_grants WHERE refresh_token = ${digest(refresh)}
        AND client_id = ${app.id} AND resource = ${resourceOf(origin)} AND expires > ${time}`
      if (!row || typeof row.id !== 'string') throw new OAuthError('invalid_grant')
      return issue(row.id, String(row.access))
    }
    throw new OAuthError('unsupported_grant_type')
  }

  function authenticate(origin: Origin, header: string | undefined) {
    const token = /^Bearer (chitra_at_[\w-]{43})$/i.exec(header ?? '')?.[1]
    if (!token) return
    const time = now()
    const row = sql.get`SELECT id, access FROM oauth_grants WHERE access_token = ${digest(token)}
      AND access_expires > ${time} AND expires > ${time} AND resource = ${resourceOf(origin)}`
    if (!row || typeof row.id !== 'string') return
    sql.run`UPDATE oauth_grants SET last_used = ${time} WHERE id = ${row.id} AND (last_used IS NULL OR last_used < ${time - 10_000})`
    return { id: row.id, editable: row.access === 'edit' }
  }

  function manage(method: string, input?: unknown) {
    if (method === 'GET') {
      return { clients: sql.all`SELECT g.id, c.name, g.access, g.created, g.last_used FROM oauth_grants g
        JOIN oauth_clients c ON c.id = g.client_id WHERE g.code IS NULL AND g.expires > ${now()} ORDER BY g.created DESC` }
    }
    if (method !== 'DELETE') throw new HttpError(405, 'Method not allowed.')
    const { id } = z.strictObject({ id: z.uuid() }).parse(input)
    sql.run`DELETE FROM oauth_grants WHERE id = ${id}`
    return {}
  }

  return { metadata, challenge, register, request, approve, token, authenticate, manage }
}
