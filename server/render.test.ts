import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { buildLayers } from './operations.ts'
import { renderFrame } from './render.ts'

test('PNG renders antialias text in grayscale, without LCD colour fringes', async () => {
  const [layer] = buildLayers([{
    kind: 'frame', name: 'Note', w: 480, h: 120, fill: '#ffffff', layout: 'column', padX: 16, padY: 16,
    children: [{ kind: 'text', name: 'Body', text: 'Grey body text at 15 px shows colour fringes if subpixel antialiasing is on.', fontSize: 15, color: '#202025', width: 'fill' }],
  }])
  assert(layer)
  for (const format of ['png', 'png2x'] as const) {
    const [png] = await renderFrame({ targets: [{ layer }], format, distDir: resolve('dist'), asset: () => undefined })
    assert(png)
    const { data, info } = await sharp(png.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    let chromatic = 0
    for (let i = 0; i < data.length; i += info.channels) {
      const [r = 0, g = 0, b = 0] = data.subarray(i, i + 3)
      if (Math.max(r, g, b) - Math.min(r, g, b) > 40) chromatic++
    }
    assert.equal(chromatic, 0, `${chromatic} chromatic pixels in the ${format} render`)
  }
})
