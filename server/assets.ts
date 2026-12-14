import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import sharp from 'sharp'
import { HttpError, readBody } from './http.ts'

export async function readAsset(req: IncomingMessage) {
  const mime = req.headers['content-type']
  return validateAsset(mime, await readBody(req, 8 * 1024 * 1024))
}

export async function validateAsset(mime: string | undefined, data: Buffer) {
  if (data.length > 8 * 1024 * 1024) throw new HttpError(413, 'Image exceeds 8 MiB.')
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') {
    throw new HttpError(415, 'Upload a PNG, JPEG, or WebP image.')
  }
  try {
    const image = sharp(data, { limitInputPixels: 16_000_000 })
    const metadata = await image.metadata()
    if (`image/${metadata.format}` !== mime || (metadata.pages ?? 1) > 1) {
      throw new Error('Unexpected image format')
    }
    await image.raw().toBuffer()
  } catch {
    throw new HttpError(400, 'Use a valid, static image up to 16 megapixels.')
  }
  return { id: createHash('sha256').update(data).digest('hex'), mime, data }
}
