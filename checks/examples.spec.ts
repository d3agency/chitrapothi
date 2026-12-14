import { test as base, expect, type Page } from '@playwright/test'
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { createApp } from '../server/app'
import { checkLayers } from '../server/check'
import { exampleAsset, examplesDir, renderPreview } from '../server/examples'
import { closeRenderer, renderFrame } from '../server/render'
import { assetIds, examples } from '../src/examples'

const distDir = resolve('dist')
type Box = { x: number; y: number; w: number; h: number }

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

function bounds(page: Page, selector: string) {
  return page.locator(selector).evaluate(root => {
    const origin = root.getBoundingClientRect()
    return Object.fromEntries([root, ...root.querySelectorAll('[data-id]')].map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return [node.getAttribute('data-id'), { x: x - origin.x, y: y - origin.y, w: width, h: height }]
    }))
  }) as Promise<Record<string, Box>>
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

for (const example of examples) {
  test(`${example.id} renders like its stored preview`, async () => {
    const first = example.document.layers[0]
    if (!first) throw Error('Example has no artboard')
    const [fresh, stored] = await Promise.all([renderPreview(first, distDir), readFile(resolve(examplesDir, `${example.id}.png`))])
    const sizes = await Promise.all([fresh, stored].map(async input => {
      const { width, height } = await sharp(input).metadata()
      return { width, height }
    }))
    expect(sizes[0]).toEqual(sizes[1])
    const [a, b] = await Promise.all([fresh, stored].map(input => sharp(input).flatten({ background: '#ffffff' })
      .resize({ width: 160 }).blur(1).raw().toBuffer({ resolveWithObject: true })))
    let changed = 0
    for (let i = 0; i < a!.data.length; i += a!.info.channels) {
      const delta = Math.max(...[0, 1, 2].map(c => Math.abs(a!.data[i + c]! - b!.data[i + c]!)))
      if (delta > 24) changed++
    }
    expect(changed / (a!.info.width * a!.info.height)).toBeLessThan(.001)
  })

  test(`${example.id} passes check_design with zero findings`, async () => {
    for (const artboard of example.document.layers) {
      const [inspected] = await renderFrame({ targets: [{ layer: artboard }], format: 'inspect', distDir, asset: exampleAsset })
      if (!inspected) throw Error('Nothing rendered')
      expect(checkLayers(artboard, artboard.id, JSON.parse(inspected.bytes.toString('utf8'))), artboard.name).toEqual([])
    }
  })

  test(`${example.id} exports every artboard to a ZIP that matches the canvas`, async ({ studio: page }, info) => {
    const origin = new URL(page.url()).origin
    const id = await page.evaluate(async ({ document, assets }) => {
      for (const { mime, data } of assets) {
        await fetch('/api/assets', { method: 'POST', headers: { 'content-type': mime }, body: new Uint8Array(data) })
      }
      const response = await fetch('/api/files', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Example', document }),
      })
      return (await response.json()).id
    }, { document: example.document, assets: assetIds(example.document).map(asset => {
      const file = exampleAsset(asset)
      if (!file) throw Error(`Missing asset ${asset}`)
      return { mime: file.mime, data: [...file.data] }
    }) })
    await page.goto(`${origin}/#file/${id}`)
    await expect(page.locator('.plane > div').first()).toBeVisible()
    await page.getByTitle('Actual size', { exact: true }).click()
    await page.evaluate(() => document.fonts.ready)
    const offline = await page.context().newPage()
    for (const artboard of example.document.layers) {
      const canvas = await bounds(page, `.plane > [data-id="${artboard.id}"]`)
      const [zip] = await renderFrame({ targets: [{ layer: artboard }], format: 'zip', distDir, asset: exampleAsset })
      if (!zip) throw Error('No export')
      for (const [name, content] of Object.entries(unzipSync(zip.bytes))) {
        const target = info.outputPath(artboard.id, name)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, content)
      }
      await offline.context().setOffline(true)
      await offline.goto(pathToFileURL(info.outputPath(artboard.id, 'index.html')).href)
      await offline.evaluate(() => document.fonts.ready)
      const exported = await bounds(offline, 'body > div')
      expect(Object.keys(exported).length).toBeGreaterThan(1)
      expect(mismatches(canvas, exported), artboard.name).toEqual([])
      await offline.context().setOffline(false)
    }
    await offline.close()
  })
}
