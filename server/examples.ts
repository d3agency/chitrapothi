import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import type { Layer } from '../src/model.ts'
import { renderFrame } from './render.ts'

export const examplesDir = resolve(import.meta.dirname, '../examples')
export const previewWidth = 640
const mimes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const

export function exampleAsset(id: string) {
  for (const [ext, mime] of Object.entries(mimes)) {
    const path = resolve(examplesDir, 'assets', `${id}.${ext}`)
    if (existsSync(path)) return { mime, data: readFileSync(path) }
  }
}

export async function renderPreview(layer: Layer, distDir: string) {
  const [render] = await renderFrame({ targets: [{ layer }], format: 'png2x', distDir, asset: exampleAsset })
  if (!render) throw new Error(`Could not render ${layer.name}.`)
  return sharp(render.bytes).resize({ width: previewWidth }).png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer()
}
