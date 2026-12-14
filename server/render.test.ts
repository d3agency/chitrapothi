import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { buildLayers } from './operations.ts'
import { closeRenderer, renderFrame } from './render.ts'

after(closeRenderer)

const [layer] = buildLayers([{
  kind: 'frame', name: 'Note', w: 480, h: 120, fill: '#ffffff', layout: 'column', padX: 16, padY: 16,
  children: [{ kind: 'text', name: 'Body', text: 'Grey body text at 15 px shows colour fringes if subpixel antialiasing is on.', fontSize: 15, color: '#202025', width: 'fill' }],
}])
assert(layer)
const render = (format: 'png' | 'png2x' | 'html') => renderFrame({ targets: [{ layer }], format, distDir: resolve('dist'), asset: () => undefined })

test('PNG renders antialias text in grayscale, without LCD colour fringes', async () => {
<<<<<<< HEAD
=======
  const [layer] = buildLayers([{
    kind: 'frame', name: 'Note', w: 480, h: 120, fill: '#ffffff', layout: 'column', padding: 16,
    children: [{ kind: 'text', name: 'Body', text: 'Grey body text at 15 px shows colour fringes if subpixel antialiasing is on.', fontSize: 15, color: '#202025', width: 'fill' }],
  }])
  assert(layer)
>>>>>>> origin/main
  for (const format of ['png', 'png2x'] as const) {
    const [png] = await render(format)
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

test('the shared browser caps concurrent renders at two and relaunches after it closes', async () => {
  const results = await Promise.allSettled([render('html'), render('html'), render('html')])
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'fulfilled', 'rejected'])
  assert.match(String(results[2]?.status === 'rejected' && results[2].reason), /Renderer busy/)
  await closeRenderer()
  const [html] = await render('html')
  assert.match(html?.bytes.toString('utf8') ?? '', /Grey body text/)
})
