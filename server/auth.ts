import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { SQLTagStore } from 'node:sqlite'
import { z } from 'zod'
import { HttpError, readJson } from './http.ts'

const login = z.strictObject({ password: z.string().max(1024) })
const lifetime = 30 * 24 * 60 * 60

function derive(password: string, salt: Uint8Array) {
  const costs = { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, costs, (error, result) => error ? reject(error) : resolve(result))
  })
}

function tokenId(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createAuth(sql: SQLTagStore, now: () => number) {
  let attempts: number[] = []
  let pending = 0

  function session(req: IncomingMessage) {
    const token = /(?:^|;\s*)chitra=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
    if (!token) return null
    const id = tokenId(token)
    return sql.get`SELECT 1 FROM sessions WHERE id = ${id} AND expires > ${now()}` ? id : null
  }

  function cookie(res: ServerResponse, token: string, secure: boolean) {
    const flags = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`
    res.setHeader('Set-Cookie', `chitra=${token}; Max-Age=${token ? lifetime : 0}; ${flags}`)
  }

  async function authenticate(req: IncomingMessage, res: ServerResponse, setup: boolean, secure: boolean) {
    const { password } = login.parse(await readJson(req, 8192))
    if (Array.from(password).length < 12) throw new HttpError(400, 'Use at least 12 characters.')
    const account = sql.get`SELECT salt, digest FROM account`
    const taken = new HttpError(409, 'A password is already set.')
    if (setup && account) throw taken
    if (!setup && !account) throw new HttpError(409, 'Set a password first.')
    attempts = attempts.filter(time => time > now() - 60_000)
    if (attempts.length >= 10 || pending >= 2) {
      throw new HttpError(429, 'Too many attempts. Try again in a minute.')
    }
    attempts.push(now())
    pending++
    try {
      const salt = account?.salt ?? randomBytes(32)
      if (!(salt instanceof Uint8Array)) throw new Error('Invalid account salt')
      const digest = await derive(password, salt)
      if (setup) {
        const result = sql.run`INSERT OR IGNORE INTO account VALUES (1, ${salt}, ${digest})`
        if (!result.changes) throw taken
      } else if (!(account?.digest instanceof Uint8Array) || !timingSafeEqual(digest, account.digest)) {
        throw new HttpError(401, 'Incorrect password.')
      }
      const token = randomBytes(32).toString('hex')
      sql.run`DELETE FROM sessions WHERE expires <= ${now()}`
      sql.run`INSERT INTO sessions VALUES (${tokenId(token)}, ${now() + lifetime * 1000})`
      cookie(res, token, secure)
      return {}
    } finally {
      pending--
    }
  }

  function logout(res: ServerResponse, id: string, secure: boolean) {
    sql.run`DELETE FROM sessions WHERE id = ${id}`
    cookie(res, '', secure)
    return {}
  }

  return { session, authenticate, logout }
}
