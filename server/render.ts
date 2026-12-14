import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { chromium, type Browser } from 'playwright-core'
import { indexDesign, type Layer } from '../src/model.ts'

type Target = { layer: Layer; nodeId?: string; name?: string }
type Options = {
  targets: Target[]
  format: 'png' | 'png2x' | 'zip' | 'inspect' | 'html'
  distDir: string
  asset: (id: string) => { mime: string; data: Uint8Array } | undefined
}

const origin = 'https://render.invalid'
const media = new Map([
  ['.html', 'text/html'], ['.js', 'text/javascript'], ['.css', 'text/css'], ['.woff2', 'font/woff2'],
])
const chrome = process.env.CHROME_PATH || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : '/usr/bin/chromium')

function imagesFor({ targets, asset }: Options) {
  const nodes = indexDesign({ version: 1, layers: [...new Set(targets.map(target => target.layer))] })
  if (nodes.size > 5000) throw new Error('Render at most 5000 layers at once.')
  const images = new Map<string, { contentType: string; body: Buffer }>()
  let bytes = 0
  for (const { layer, hidden } of nodes.values()) {
    if (hidden || layer.kind !== 'image' || layer.asset === 'sunset') continue
    const path = `/api/assets/${layer.asset}`
    if (images.has(path)) continue
    const image = asset(layer.asset)
    if (!image || !/^image\/(png|jpeg|webp)$/.test(image.mime)) throw new Error('Missing or unsupported image.')
    bytes += image.data.byteLength
    if (images.size >= 16 || bytes > 32 * 1024 * 1024) throw new Error('Render up to 16 images or 32 MiB at once.')
    images.set(path, { body: Buffer.from(image.data), contentType: image.mime })
  }
  return images
}

let active = 0
let shared: Promise<Browser> | undefined
let idle: NodeJS.Timeout | undefined

function launch() {
  const pending = (async () => {
    const home = await mkdtemp(join(tmpdir(), 'chitra-render-'))
    try {
      const browser = await chromium.launch({
        executablePath: chrome, timeout: 10_000, chromiumSandbox: process.platform === 'darwin',
        env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin' },
        args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-lcd-text'],
      })
      browser.once('disconnected', () => {
        if (shared === pending) shared = undefined
        void rm(home, { recursive: true, force: true })
      })
      return browser
    } catch (error) {
      await rm(home, { recursive: true, force: true })
      throw error
    }
  })()
  pending.catch(() => { if (shared === pending) shared = undefined })
  return pending
}

export async function closeRenderer() {
  clearTimeout(idle)
  const pending = shared
  shared = undefined
  await (await pending?.catch(() => undefined))?.close()
}

export async function renderFrame(options: Options): Promise<{ bytes: Buffer; mime: string }[]> {
  if (active >= 2) throw new Error('Renderer busy. Try again shortly.')
  active++
  clearTimeout(idle)
  let context: Awaited<ReturnType<Browser['newContext']>> | undefined
  let deadline: NodeJS.Timeout | undefined
  try {
    const { targets, format, distDir } = options
    const images = imagesFor(options)
    const scale = format === 'png2x' ? 2 : 1
    shared ??= launch()
    const browser = await shared
    context = await browser.newContext({
      deviceScaleFactor: scale, offline: true, serviceWorkers: 'block', acceptDownloads: format === 'zip',
    })
    const owned = context
    deadline = setTimeout(() => void owned.close({ reason: 'Render timed out.' }), 10_000 + 5_000 * targets.length)
    await context.route('**/*', async route => {
      const request = route.request()
      if (request.method() !== 'GET' || !request.url().startsWith(`${origin}/`)) return route.abort()
      const path = request.url().slice(origin.length)
      const image = images.get(path)
      if (image) return route.fulfill(image)
      if (path !== '/render.html' && !/^\/assets\/[\w-]+\.(js|css|woff2)$/.test(path)) return route.abort()
      const body = await readFile(join(distDir, path)).catch(() => undefined)
      if (!body) return route.abort()
      return route.fulfill({ body, contentType: media.get(extname(path)) })
    })
    const results = []
    for (const target of targets) {
      const page = await context.newPage()
      await page.goto(`${origin}/render.html`)
      const view = await page.evaluateHandle(input => window.renderLayer(input.layer, input.nodeId, input.name), target)
      if (format === 'inspect' || format === 'html') {
        const body = await view.evaluate((frame, format) => frame[format](), format)
        results.push({ bytes: Buffer.from(body), mime: format === 'html' ? 'text/html' : 'application/json' })
      } else if (format === 'zip') {
        const [download] = await Promise.all([page.waitForEvent('download'), view.evaluate(frame => frame.zip())])
        results.push({ bytes: await readFile(await download.path()), mime: 'application/zip' })
      } else {
        const size = await view.evaluate(frame => frame.size)
        if (!size.width || !size.height) throw new Error('Cannot export an empty layer.')
        if (size.width > 16000 || size.height > 16000 || size.width * size.height * scale * scale > 32_000_000) {
          throw new Error('Reduce the layer size or scale. PNGs support up to 16000 CSS pixels per side and 32 megapixels.')
        }
        const bytes = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, ...size }, omitBackground: true })
        results.push({ bytes, mime: 'image/png' })
      }
      await page.close()
    }
    return results
  } finally {
    clearTimeout(deadline)
    await context?.close().catch(() => {})
    active--
    if (!active) idle = setTimeout(() => void closeRenderer(), 30_000).unref()
  }
}
