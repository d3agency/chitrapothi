import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { examples } from '../src/examples.ts'
import { indexDesign, parseDesign } from '../src/model.ts'
import { renderFrame } from '../server/render.ts'

const root = resolve(import.meta.dirname, '..')
const distDir = resolve(root, 'dist')
const mimes = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const

function asset(id: string) {
  for (const [ext, mime] of Object.entries(mimes)) {
    const path = resolve(root, 'examples/assets', `${id}.${ext}`)
    if (existsSync(path)) return { mime, data: readFileSync(path) }
  }
}

for (const { id } of examples) {
  const path = resolve(root, 'examples', `${id}.json`)
  const document = parseDesign(JSON.parse(readFileSync(path, 'utf8')))
  const index = indexDesign(document)
  const renders = await renderFrame({ targets: document.layers.map(layer => ({ layer })), format: 'inspect', distDir, asset })
  for (const { bytes } of renders) {
    const { bounds } = JSON.parse(bytes.toString('utf8')) as { bounds: Record<string, { w: number; h: number }> }
    for (const [key, box] of Object.entries(bounds)) {
      const node = index.get(key)?.layer
      if (!node) continue
      if (node.width !== 'fixed') node.w = Math.max(1, Math.round(box.w))
      if (node.height !== 'fixed') node.h = Math.max(1, Math.round(box.h))
    }
  }
  writeFileSync(path, JSON.stringify(document, null, 2) + '\n')
  const first = document.layers[0]
  if (!first) throw new Error(`${id} has no artboard.`)
  const [render] = await renderFrame({ targets: [{ layer: first }], format: 'png2x', distDir, asset })
  if (!render) throw new Error(`Could not render ${id}.`)
  const preview = await sharp(render.bytes).resize({ width: 640 }).png({ compressionLevel: 9, palette: true, quality: 90 }).toBuffer()
  writeFileSync(resolve(root, 'examples', `${id}.png`), preview)
  console.log(`${id}: ${document.layers.map(l => `${l.w} × ${l.h}`).join(', ')}, preview ${Math.round(preview.byteLength / 1024)} KB`)
}
