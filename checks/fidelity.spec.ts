import { test as base, expect, type Page } from '@playwright/test'
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { createApp } from '../server/app'
import { closeRenderer, renderFrame } from '../server/render'
import { fontLibrary } from '../src/fonts'
import { formatVersion } from '../src/model'
import { fidelityArtboard } from './fidelity-fixture'

const distDir = resolve('dist')
const baselines = resolve(import.meta.dirname, 'fidelity')
type Box = { x: number; y: number; w: number; h: number }
type Measured = { bounds: Record<string, Box>; lines: Record<string, number> }

base.afterAll(closeRenderer)

const test = base.extend<{ studio: Page }>({
  studio: async ({ page }, use) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'chitra-'))
    const server = createApp({ dataDir, distDir })
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    try {
      await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
      const address = server.address()
      if (!address || typeof address === 'string') throw Error('No test server')
      await page.goto(`http://127.0.0.1:${address.port}`)
      await page.getByPlaceholder('New password').fill(randomUUID())
      await page.getByText('Create password').click()
      await expect(page.getByRole('heading', { name: 'Files' })).toBeVisible()
      await use(page)
      expect(errors).toEqual([])
    } finally {
      server.closeAllConnections()
      await new Promise<void>(done => server.close(() => done()))
      await rm(dataDir, { recursive: true, force: true })
    }
  },
})

function measure(page: Page, selector: string) {
  return page.locator(selector).evaluate(root => {
    const origin = root.getBoundingClientRect()
    const nodes = [root, ...root.querySelectorAll('[data-id]')]
    const bounds = Object.fromEntries(nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return [node.getAttribute('data-id'), { x: x - origin.x, y: y - origin.y, w: width, h: height }]
    }))
    const lines = Object.fromEntries(nodes.filter(node => !node.querySelector('[data-id]') && node.textContent?.trim()).map(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0).sort((a, b) => a.top - b.top)
      let count = 0
      let bottom = -Infinity
      for (const rect of rects) {
        if (rect.top >= bottom - .5) {
          count++
          bottom = rect.bottom
        } else bottom = Math.max(bottom, rect.bottom)
      }
      return [node.getAttribute('data-id'), count]
    }))
    return { bounds, lines }
  }) as Promise<Measured>
}

function mismatches(canvas: Record<string, Box>, exported: Record<string, Box>) {
  const ids = new Set([...Object.keys(canvas), ...Object.keys(exported)])
  return [...ids].flatMap(id => {
    const a = canvas[id]
    const b = exported[id]
    if (a && b && (['x', 'y', 'w', 'h'] as const).every(key => Math.abs(a[key] - b[key]) < .5)) return []
    return [{ id, canvas: a, exported: b }]
  })
}

async function changedPixels(fresh: Buffer, stored: Buffer) {
  const sizes = await Promise.all([fresh, stored].map(async input => {
    const { width, height } = await sharp(input).metadata()
    return { width, height }
  }))
  expect(sizes[0]).toEqual(sizes[1])
  const [a, b] = await Promise.all([fresh, stored].map(input => sharp(input).flatten({ background: '#ffffff' })
    .resize({ width: Math.round(sizes[0]!.width! / 3) }).blur(1).raw().toBuffer({ resolveWithObject: true })))
  let changed = 0
  for (let i = 0; i < a!.data.length; i += a!.info.channels) {
    const delta = Math.max(...[0, 1, 2].map(c => Math.abs(a!.data[i + c]! - b!.data[i + c]!)))
    if (delta > 24) changed++
  }
  return changed / (a!.info.width * a!.info.height)
}

for (const width of [360, 720]) {
  test(`fonts, decorations, rich text, alpha, per-side values and icons wrap identically on canvas, in the ZIP and in the PNG at ${width} px`, async ({ studio: page }, info) => {
    const artboard = fidelityArtboard(width)
    const origin = new URL(page.url()).origin
    const id = await page.evaluate(async document => {
      const response = await fetch('/api/files', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Fidelity', document }),
      })
      return (await response.json()).id
    }, { version: formatVersion, layers: [artboard] })
    await page.goto(`${origin}/#file/${id}`)
    await expect(page.locator('.plane > div').first()).toBeVisible()
    await page.getByTitle('Actual size', { exact: true }).click()
    await page.evaluate(() => document.fonts.ready)
    const canvas = await measure(page, `.plane > [data-id="${artboard.id}"]`)
    expect(Object.values(canvas.lines).filter(count => count > 1).length).toBeGreaterThan(width === 360 ? 10 : 1)

    const [zip] = await renderFrame({ targets: [{ layer: artboard }], format: 'zip', distDir, asset: () => undefined })
    if (!zip) throw Error('No export')
    const files = unzipSync(zip.bytes)
    expect(new TextDecoder().decode(files['fonts/fonts.css']).match(/@font-face/g)?.length).toBeGreaterThanOrEqual(fontLibrary.length)
    for (const [name, content] of Object.entries(files)) {
      const target = info.outputPath('zip', name)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content)
    }
    const offline = await page.context().newPage()
    await offline.context().setOffline(true)
    await offline.goto(pathToFileURL(info.outputPath('zip', 'index.html')).href)
    await offline.evaluate(() => document.fonts.ready)
    const exported = await measure(offline, 'body > div')
    expect(exported.lines).toEqual(canvas.lines)
    expect(mismatches(canvas.bounds, exported.bounds)).toEqual([])
    await offline.context().setOffline(false)
    await offline.close()

    const [png] = await renderFrame({ targets: [{ layer: artboard }], format: 'png', distDir, asset: () => undefined })
    if (!png) throw Error('No PNG')
    const baseline = resolve(baselines, `fidelity-${width}.png`)
    if (process.env.UPDATE_FIDELITY) await writeFile(baseline, png.bytes)
    await writeFile(info.outputPath(`fidelity-${width}.png`), png.bytes)
    expect(await changedPixels(png.bytes, await readFile(baseline))).toBeLessThan(.002)
  })
}
