import { test, expect } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp, { type OutputInfo } from 'sharp'
import { fontLibrary, fontPackage } from '../src/fonts'
import { exampleAsset } from '../server/examples'
import { importHtml } from '../server/html'
import { closeRenderer, renderFrame } from '../server/render'

const fixtures = resolve('server/fixtures/html')
const fonts = resolve('node_modules/@fontsource-variable')
const origin = 'https://fixture.invalid'
const baseline = readFileSync(join(fixtures, 'baseline.css'), 'utf8')
const faces = fontLibrary.flatMap(({ family, weights, italic }) => (italic ? ['normal', 'italic'] : ['normal']).map(style =>
  `@font-face { font-family: "${family}"; font-style: ${style}; font-weight: ${weights[0]} ${weights[1]}; src: url("${origin}/fonts/${fontPackage(family)}/files/${fontPackage(family)}-latin-wght-${style}.woff2") format("woff2"); }`)).join('\n')

test.afterAll(closeRenderer)

type Raw = { data: Buffer, info: OutputInfo }

function changedPixels(a: Raw, b: Raw) {
  const { width, height, channels } = a.info
  const mask = Buffer.alloc(width * height, 255)
  const nearest = (from: Buffer, to: Buffer, x: number, y: number) => {
    let best = 255
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const i = (y * width + x) * channels, j = (ny * width + nx) * channels
      best = Math.min(best, Math.max(...[0, 1, 2].map(c => Math.abs(from[i + c]! - to[j + c]!))))
    }
    return best
  }
  let changed = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (Math.max(nearest(a.data, b.data, x, y), nearest(b.data, a.data, x, y)) <= 12) continue
    mask[y * width + x] = 0
    changed++
  }
  return { ratio: changed / (width * height), mask }
}

for (const file of readdirSync(fixtures).filter(name => name.endsWith('.html')).sort()) {
  test(`${file} imports with zero warnings and looks like the same HTML in Chrome`, async ({ page }, info) => {
    const html = readFileSync(join(fixtures, file), 'utf8')
    const { layers, warnings } = importHtml(html)
    expect(warnings).toEqual([])
    expect(layers).toHaveLength(1)

    await page.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><style>${faces}\n${baseline}</style><body>${html}</body>` })
      if (path === '/sunset') return route.fulfill({ contentType: 'image/svg+xml', body: readFileSync(resolve('src/cover.svg')) })
      const image = exampleAsset(path.slice(1))
      if (/^\/[0-9a-f]{64}$/.test(path) && image) return route.fulfill({ contentType: image.mime, body: Buffer.from(image.data) })
      const font = /^\/fonts\/([a-z0-9-]+\/files\/[a-z0-9-]+\.woff2)$/.exec(path)?.[1]
      return font ? route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(fonts, font)) }) : route.abort()
    })
    await page.goto(`${origin}/`)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => [...document.images].every(image => image.complete && image.naturalWidth > 0))
    const chrome = await page.locator('body > *').first().screenshot({ omitBackground: true })
    const [imported] = await renderFrame({ targets: [{ layer: layers[0]! }], format: 'png', distDir: resolve('dist'), asset: exampleAsset })
    const [a, b] = await Promise.all([chrome, imported!.bytes].map(input =>
      sharp(input).flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true })))
    await info.attach('chrome.png', { body: chrome, contentType: 'image/png' })
    await info.attach('imported.png', { body: imported!.bytes, contentType: 'image/png' })
    expect({ width: b!.info.width, height: b!.info.height }).toEqual({ width: a!.info.width, height: a!.info.height })
    const { ratio, mask } = changedPixels(a!, b!)
    if (ratio >= .0005) {
      const diff = await sharp(mask, { raw: { width: a!.info.width, height: a!.info.height, channels: 1 } }).png().toBuffer()
      await info.attach('diff.png', { body: diff, contentType: 'image/png' })
    }
    expect(ratio).toBeLessThan(.0005)
  })
}
