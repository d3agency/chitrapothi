import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { examples } from '../src/examples.ts'
import { indexDesign, parseDesign } from '../src/model.ts'
import { exampleAsset, examplesDir, renderPreview } from '../server/examples.ts'
import { closeRenderer, renderFrame } from '../server/render.ts'

const distDir = resolve(import.meta.dirname, '../dist')

for (const { id } of examples) {
  const path = resolve(examplesDir, `${id}.json`)
  const document = parseDesign(JSON.parse(readFileSync(path, 'utf8')))
  const index = indexDesign(document)
  const renders = await renderFrame({ targets: document.layers.map(layer => ({ layer })), format: 'inspect', distDir, asset: exampleAsset })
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
  const preview = await renderPreview(first, distDir)
  writeFileSync(resolve(examplesDir, `${id}.png`), preview)
  console.log(`${id}: ${document.layers.map(l => `${l.w} × ${l.h}`).join(', ')}, preview ${Math.round(preview.byteLength / 1024)} KB`)
}
await closeRenderer()
