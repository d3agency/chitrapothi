import type { IncomingMessage } from 'node:http'

export class HttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function readBody(req: IncomingMessage, limit: number) {
  const large = new HttpError(413, 'Request is too large.')
  if (Number(req.headers['content-length']) > limit) throw large
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) throw large
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}

export async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected application/json.')
  }
  const bytes = await readBody(req, limit)
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new HttpError(400, 'Invalid JSON.')
  }
}
