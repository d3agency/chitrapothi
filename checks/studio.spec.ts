import { test as base, expect, type Page, type Locator } from '@playwright/test'
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { createApp } from '../server/app'
import { importHtml } from '../server/html'
import { artboards, assetIds, exampleDocument, examples } from '../src/examples'
import { fontFamilies } from '../src/fonts'
import { formatVersion, newFrame, newImage, newRect, newText, type Layer } from '../src/model'

const test = base.extend<{ studio: Page }>({
  studio: async ({ page }, use) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'chitra-'))
    const server = createApp({ dataDir, distDir: resolve('dist') })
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

async function open(page: Page, sample = false) {
  await page.getByRole('button', { name: sample ? 'Pricing card 420 × 564' : 'Blank file Start from scratch', exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByLabel('Canvas', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function pickFont(page: Page, family: string) {
  await page.getByLabel('Font', { exact: true }).click()
  await page.getByRole('option', { name: family, exact: true }).click()
  await expect(page.getByRole('listbox', { name: 'Fonts' })).toHaveCount(0)
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
  await page.mouse.up()
}

async function rect(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw Error('Expected visible element')
  return box
}

async function setNumber(page: Page, label: string, value: number) {
  const field = page.getByRole('spinbutton', { name: label, exact: true })
  await field.fill(String(value))
  await field.press('Enter')
}

test('draw, select siblings, move, undo one drag, redo, lock, resize and duplicate', async ({ studio: page }) => {
  await open(page)
  const frames = page.locator('.plane > [data-id]')
  for (const x of [340, 730]) {
    await page.getByLabel('Frame', { exact: true }).click()
    await drag(page, x, 180, 320, 420)
  }
  await expect(frames).toHaveCount(2)
  await expect(frames.first()).toHaveCSS('width', '320px')
  for (const x of [375, 500]) {
    await page.getByLabel('Rectangle', { exact: true }).click()
    await drag(page, x, 240, 80, 65)
  }
  const children = frames.first().locator('[data-id]')
  await expect(children).toHaveCount(2)
  await drag(page, 400, 260, 25, 90)
  expect((await rect(children.first())).y).toEqual(330)
  await page.keyboard.press('Meta+z')
  expect((await rect(children.first())).y).toEqual(240)
  await expect(page.locator('.chosen .layer-name')).toHaveText('Rectangle')
  await page.keyboard.press('Meta+Shift+z')
  expect((await rect(children.first())).y).toEqual(330)
  await children.last().click({ modifiers: ['Shift'] })
  await page.getByTitle('Align top').click()
  expect((await rect(children.first())).y).toEqual(240)
  await children.first().click()
  await page.locator('.layer-name').filter({ hasText: 'Rectangle' }).first().click()
  await page.locator('.chosen').getByTitle('Lock', { exact: true }).click()
  await page.keyboard.press('Delete')
  await expect(children).toHaveCount(2)
  await page.locator('.chosen').getByTitle('Unlock').click()
  const handle = await rect(page.locator('[data-handle="se"]'))
  await drag(page, handle.x + 4, handle.y + 4, 30, 15)
  expect((await rect(children.first())).width).toEqual(110)
  await page.keyboard.press('Meta+d')
  await expect(children).toHaveCount(3)
  await page.keyboard.press('Backspace')
  await expect(children).toHaveCount(2)
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('create a file from an example in the gallery with its bundled preview and fresh layer IDs', async ({ studio: page }) => {
  const stored = JSON.parse(await readFile('examples/pricing-card.json', 'utf8'))
  const card = page.getByRole('button', { name: 'Pricing card 420 × 564', exact: true })
  const preview = card.locator('img')
  await expect(preview).toHaveJSProperty('complete', true)
  expect(await preview.evaluate(img => img instanceof HTMLImageElement && img.naturalWidth === 640 &&
    new URL(img.src).origin === location.origin)).toBe(true)
  await card.click()
  await expect(page.getByLabel('File name')).toHaveValue('Pricing card')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  const frame = page.locator('.plane > div')
  await expect(frame.getByText('Studio Pro', { exact: true })).toBeVisible()
  await expect(frame).toHaveCSS('width', '420px')
  await expect(frame).toHaveCSS('height', '564px')
  expect(await frame.getAttribute('data-id')).not.toBe(stored.layers[0].id)
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.getByTitle('All files').click()
  await expect(page.getByRole('link', { name: 'Pricing card' })).toBeVisible()
})

test('create a file from an example that ships image assets and the canvas draws every bundled image', async ({ studio: page }) => {
  const example = examples.find(({ id }) => id === 'product-checkout')!
  const images = assetIds(exampleDocument(example.id))
  expect(images.length).toBeGreaterThan(0)
  await page.getByRole('button', { name: `${example.name} ${artboards(example).map(({ w, h }) => `${w} × ${h}`).join(', ')}`, exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText('Saved')
  for (const id of images) {
    const image = page.locator(`.plane img[src="/api/assets/${id}"]`).first()
    await image.scrollIntoViewIfNeeded()
    await expect(image).toHaveJSProperty('complete', true)
    expect(await image.evaluate(img => img instanceof HTMLImageElement && img.naturalWidth > 0)).toBe(true)
  }
})

test('inline editing reflows a flex card and keeps nested hits at three zoom levels', async ({ studio: page }) => {
  await open(page, true)
  const price = page.locator('.plane').getByText('$24')
  const button = page.locator('.plane').getByText('Start free trial', { exact: true })
  const title = page.locator('.plane').getByText('Studio Pro', { exact: true })
  const before = { price: await rect(price), button: await rect(button) }
  await title.dblclick()
  await expect(page.locator('[contenteditable]')).toBeFocused()
  await page.keyboard.insertText('Studio Pro for independent designers and creative teams')
  await page.keyboard.press('Meta+Enter')
  const dy = (await rect(price)).y - before.price.y
  expect(dy).toBeGreaterThan(20)
  expect((await rect(button)).y - before.button.y).toBeCloseTo(dy)
  await page.locator('.tree').getByText('Pricing card').click()
  await setNumber(page, 'W', 720)
  const wide = (await rect(price)).y
  await setNumber(page, 'W', 360)
  expect((await rect(price)).y).toBeGreaterThan(wide)
  for (const control of ['Zoom out', 'Actual size', 'Zoom in']) {
    await page.getByTitle(control, { exact: true }).click()
    await price.click()
    await expect(page.getByLabel('Content', { exact: true })).toHaveValue('$24')
  }
  await pickFont(page, 'Lora')
  await expect(price).toHaveCSS('font-family', 'Lora, serif')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.getByTitle('All files').click()
  await page.getByRole('link', { name: 'Pricing card' }).click()
  await expect(price).toHaveCSS('font-family', 'Lora, serif')
  await expect(page.locator('.plane').getByText('Studio Pro for independent designers', { exact: false })).toBeVisible()
})

test('a second tab cannot write, failed saves retry and stale changes become a copy', async ({ studio: page }) => {
  await open(page, true)
  const other = await page.context().newPage()
  await other.goto(page.url())
  await expect(other.getByRole('status')).toContainText('Read only')
  await expect(other.getByLabel('Frame', { exact: true })).toBeDisabled()
  const save = '**/api/files/*'
  await page.route(save, route => route.abort())
  await setNumber(page, 'W', 360)
  await expect(page.getByRole('status')).toContainText(/Not saved|Save failed/)
  await page.unroute(save)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.route(save, route => route.fulfill({ status: 409, json: { error: 'Changed elsewhere' } }))
  await setNumber(page, 'W', 620)
  await page.getByRole('button', { name: 'Save as copy' }).click()
  await expect(page.locator('.studio-file strong')).toHaveText('Pricing card copy')
  await expect(page.locator('.plane > div')).toHaveCSS('width', '620px')
  await other.close()
})

test('duplicate a card, resize it, change cover fit, trash and restore with the image intact', async ({ studio: page }) => {
  await open(page, true)
  await page.getByTitle('Duplicate', { exact: true }).click()
  const frames = page.locator('.plane > div')
  await expect(frames).toHaveCount(2)
  await setNumber(page, 'W', 360)
  await page.getByTitle('Fit all (Shift+1)').click()
  await expect(frames.first()).toHaveCSS('width', '420px')
  await expect(frames.last()).toHaveCSS('width', '360px')
  const image = frames.last().locator('img')
  await image.click()
  const upload = page.waitForEvent('filechooser')
  await page.getByText('Replace image').click()
  const buffer = await sharp({ create: { width: 112, height: 184, channels: 3, background: '#5a71fa' } }).png().toBuffer()
  await (await upload).setFiles({ name: 'test.png', mimeType: 'image/png', buffer })
  await expect(image).toHaveJSProperty('naturalWidth', 112)
  await page.getByLabel('Fit', { exact: true }).selectOption('contain')
  await expect(image).toHaveCSS('object-fit', 'contain')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.getByTitle('All files').click()
  await page.getByLabel('Rename Pricing card').click()
  await page.getByLabel('File name').fill('Alpine')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await page.getByLabel('Duplicate Alpine').click()
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Alpine copy' })).toBeVisible()
  await page.getByLabel('Move to trash Alpine', { exact: true }).click()
  await page.getByRole('link', { name: 'Alpine copy' }).click()
  await expect(image).toHaveJSProperty('naturalWidth', 112)
  await page.getByTitle('All files').click()
  await page.getByRole('button', { name: 'Trash', exact: true }).click()
  await page.getByLabel('Restore Alpine').click()
  await expect(page.getByText('Trash is empty')).toBeVisible()
  await page.getByText('All files', { exact: true }).click()
  await page.getByRole('link', { name: 'Alpine', exact: true }).click()
  await expect(image).toHaveJSProperty('naturalWidth', 112)
  await expect(image).toHaveCSS('object-fit', 'contain')
})

test('free layers become a flex row, reorder by drag and return to free layout', async ({ studio: page }) => {
  await open(page)
  await page.keyboard.press('f')
  await drag(page, 360, 160, 500, 360)
  await page.keyboard.press('r')
  await drag(page, 390, 200, 100, 90)
  await page.keyboard.press('t')
  await page.mouse.click(580, 220)
  await expect(page.locator('[contenteditable]')).toBeFocused()
  await page.keyboard.insertText('Flexible title')
  await page.keyboard.press('Meta+Enter')
  await page.keyboard.press('Escape')
  const layout = page.getByLabel('Layout', { exact: true })
  await layout.selectOption('row')
  await setNumber(page, 'Pad X', 20)
  await setNumber(page, 'Gap', 24)
  const text = page.locator('.plane').getByText('Flexible title')
  expect((await rect(text)).x).toBe(504)
  await drag(page, 400, 180, 280, 0)
  expect((await rect(text)).x).toBe(380)
  await page.getByTitle('Undo', { exact: true }).click()
  expect((await rect(text)).x).toBe(504)
  await page.keyboard.press('Escape')
  await layout.selectOption('free')
  expect((await rect(text)).x).toBe(504)
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('baseline align lines up text of different sizes in a row, and undo restores center', async ({ studio: page }) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  const baseline = (text: string) => plane.getByText(text, { exact: true }).evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    return box.bottom - parseFloat(getComputedStyle(node).fontSize) * 0.2421875
  })
  await page.locator('.tree').getByText('Price', { exact: true }).click()
  const align = page.getByLabel('Align', { exact: true })
  await expect(align).toHaveValue('center')
  expect(Math.abs(await baseline('$24') - await baseline('per month, billed yearly'))).toBeGreaterThan(3)
  await align.selectOption('baseline')
  await expect.poll(async () => Math.abs(await baseline('$24') - await baseline('per month, billed yearly'))).toBeLessThan(.5)
  await page.getByTitle('Undo', { exact: true }).click()
  await expect(align).toHaveValue('center')
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('export a sample to PNG and an offline ZIP with matching layout', async ({ studio: page }, info) => {
  await open(page, true)
  const frame = page.locator('.plane > div')
  const original = await rect(frame)
  for (const label of ['PNG 1×', 'PNG 2×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    const file = await download
    const path = info.outputPath(file.suggestedFilename())
    await file.saveAs(path)
    if (label.startsWith('PNG')) {
      const scale = label.includes('2') ? 2 : 1
      const image = sharp(path)
      const meta = await image.metadata()
      expect(meta.width).toBe(Math.round(original.width) * scale)
      expect(meta.height).toBe(Math.round(original.height) * scale)
      const { channels } = await image.stats()
      expect(channels[0]?.stdev).toBeGreaterThan(40)
    } else {
      const zip = unzipSync(await readFile(path))
      expect(Object.keys(zip).filter(name => name.startsWith('fonts/')).sort()).toEqual(['fonts/Inter-LICENSE.txt', 'fonts/fonts.css'])
      for (const [name, content] of Object.entries(zip)) {
        const target = info.outputPath('unpacked', name)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, content)
      }
      const offline = await page.context().newPage()
      await offline.context().setOffline(true)
      await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
      await offline.evaluate(() => document.fonts.ready)
      const offlineTitle = await rect(offline.getByText('Studio Pro'))
      const onCanvas = await rect(page.locator('.plane').getByText('Studio Pro'))
      expect(offlineTitle.y).toBeCloseTo(onCanvas.y - original.y, 0)
      expect(offlineTitle.width).toBeCloseTo(onCanvas.width, 0)
      await expect(offline.locator('img')).toHaveJSProperty('complete', true)
      expect(await offline.locator('img').evaluate(img => img instanceof HTMLImageElement && img.naturalWidth > 0)).toBe(true)
      await offline.context().setOffline(false)
      await offline.close()
    }
  }
})

async function pixel(path: string, x: number, y: number) {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (Math.round(y) * info.width + Math.round(x)) * 4
  return { r: data[at] ?? 0, g: data[at + 1] ?? 0, b: data[at + 2] ?? 0, a: data[at + 3] ?? 0 }
}

test('export only the selected text or button, from the header and the context menu', async ({ studio: page }, info) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  async function save(label: string) {
    const download = page.waitForEvent('download')
    await page.locator('.download-menu').getByRole('button', { name: label }).click()
    const file = await download
    await expect(page.locator('.download-menu')).toHaveCount(0)
    const path = info.outputPath(file.suggestedFilename())
    await file.saveAs(path)
    return { path, name: file.suggestedFilename(), meta: await sharp(path).metadata().catch(() => undefined) }
  }

  const price = plane.getByText('$24')
  await price.click()
  const text = await rect(price)
  const row = await rect(price.locator('..'))
  await page.getByRole('button', { name: 'Export Amount', exact: true }).click()
  await expect(page.locator('.download-menu strong')).toHaveText('Amount')
  await expect(page.locator('.download-menu')).not.toContainText('Transparent')
  const priceOnly = await save('PNG 1×')
  expect(priceOnly.name).toBe('Amount.png')
  expect(priceOnly.meta?.width).toBe(Math.ceil(text.width - .01))
  expect(priceOnly.meta?.height).toBe(Math.ceil(text.height - .01))
  expect(priceOnly.meta?.width).toBeLessThan(row.width / 2)
  expect((await pixel(priceOnly.path, 0, 0)).a).toBe(0)

  const button = plane.getByText('Start free trial', { exact: true }).locator('..')
  const box = await rect(button)
  await page.mouse.click(box.x + box.width / 2, box.y + 4, { button: 'right' })
  const menu = page.locator('.download-menu')
  await expect(menu.locator('strong')).toHaveText('Primary button')
  await expect(page.locator('.tree .chosen .layer-name')).toHaveText('Primary button')
  await expect(page.getByRole('button', { name: 'Export Primary button', exact: true })).toBeVisible()
  expect((await rect(menu)).x).toBeCloseTo(box.x + box.width / 2, 0)
  for (const scale of [1, 2]) {
    if (scale === 2) await page.mouse.click(box.x + box.width / 2, box.y + 4, { button: 'right' })
    const png = await save(scale === 1 ? 'PNG 1×' : 'PNG 2×')
    expect(png.name).toBe(scale === 1 ? 'Primary button.png' : 'Primary button@2x.png')
    expect(png.meta?.width).toBe(Math.round(box.width) * scale)
    expect(png.meta?.height).toBe(Math.round(box.height) * scale)
    expect((await pixel(png.path, 0, 0)).a).toBe(0)
    const padding = await pixel(png.path, box.width / 2 * scale, 4 * scale)
    expect(padding.a).toBe(255)
    expect(Math.max(padding.r, padding.g, padding.b)).toBeLessThan(60)
  }

  await page.locator('.tree').getByText('Price', { exact: true }).click({ button: 'right' })
  await expect(menu.locator('strong')).toHaveText('Price')
  expect((await pixel((await save('PNG 1×')).path, 1, 1)).a).toBe(255)
  await page.getByRole('button', { name: 'Export Price', exact: true }).click()
  await menu.getByLabel('Transparent PNG background').check()
  const clear = await save('PNG 1×')
  expect((await pixel(clear.path, 1, 1)).a).toBe(0)
  expect(clear.meta?.width).toBe(Math.round(row.width))

  await page.mouse.click(box.x + box.width / 2, box.y + 4, { button: 'right' })
  const zip = unzipSync(await readFile((await save('HTML + CSS')).path))
  for (const [name, content] of Object.entries(zip)) {
    const target = info.outputPath('button', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('button', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  await expect(offline.getByText('Studio Pro')).toHaveCount(0)
  const root = await rect(offline.locator('body > div'))
  expect(root.width).toBeCloseTo(box.width, 1)
  expect(root.height).toBeCloseTo(box.height, 1)
  await expect(offline.locator('body > div')).toHaveCSS('border-radius', '12px')
  const label = await rect(offline.getByText('Start free trial', { exact: true }))
  const onCanvas = await rect(plane.getByText('Start free trial', { exact: true }))
  expect(label.x - root.x).toBeCloseTo(onCanvas.x - box.x, 1)
  expect(label.y - root.y).toBeCloseTo(onCanvas.y - box.y, 1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('every bundled font renders offline on canvas, in PNG and in the ZIP', async ({ studio: page }, info) => {
  const origin = new URL(page.url()).origin
  const remote: string[] = []
  page.on('request', request => {
    const url = request.url()
    if (!url.startsWith(origin + '/') && !/^(data|blob):/.test(url)) remote.push(url)
  })
  const sheet = { ...newFrame('Type sheet'), layout: 'column' as const, w: 640, h: 640, padding: 24, gap: 8 }
  sheet.children = fontFamilies.map(font => ({ ...newText(`${font} quick brown fox 0123`, 26), name: font, font }))
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Type sheet', document }),
    })
    return (await response.json()).id
  }, { version: formatVersion, layers: [sheet] })
  await page.goto(`${origin}/#file/${id}`)
  const frame = page.locator('.plane > div')
  await expect(frame).toBeVisible()
  await page.getByTitle('Actual size', { exact: true }).click()
  await page.evaluate(() => document.fonts.ready)
  const loaded = await page.evaluate(() => [...document.fonts]
    .filter(face => face.status === 'loaded').map(face => face.family.replace(/"/g, '')))
  expect(new Set(loaded)).toEqual(new Set(fontFamilies))
  const sheetBox = await rect(frame)
  const onCanvas = await Promise.all(fontFamilies.map(async font => {
    const box = await rect(page.locator('.plane').getByText(`${font} quick brown fox`))
    return { font, x: box.x - sheetBox.x, y: box.y - sheetBox.y, w: box.width }
  }))

  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Type sheet', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    const file = await download
    saved[label] = info.outputPath(file.suggestedFilename())
    await file.saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  const licenses = fontFamilies.map(font => `fonts/${font.replaceAll(' ', '-')}-LICENSE.txt`)
  expect(Object.keys(zip).filter(name => name.startsWith('fonts/')).sort()).toEqual(['fonts/fonts.css', ...licenses].sort())
  for (const license of licenses) expect(new TextDecoder().decode(zip[license])).toContain('SIL OPEN FONT LICENSE Version 1.1')
  expect(new TextDecoder().decode(zip['fonts/fonts.css']).match(/@font-face/g)).toHaveLength(fontFamilies.length)
  for (const [name, content] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  const start = await rect(exported)
  for (const { font, x, y, w } of onCanvas) {
    const box = await rect(offline.getByText(`${font} quick brown fox`))
    expect.soft({ font, x: Math.round(box.x - start.x), y: Math.round(box.y - start.y), w: Math.round(box.width) })
      .toEqual({ font, x: Math.round(x), y: Math.round(y), w: Math.round(w) })
  }
  const reference = await exported.screenshot()
  const [png, zipShot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect(png!.info.width).toBe(zipShot!.info.width)
  expect(png!.info.height).toBe(zipShot!.info.height)
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - zipShot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
  expect(remote).toEqual([])
})

test('export several layers or all artboards as one ZIP with de-duplicated names', async ({ studio: page }, info) => {
  await open(page, true)
  await page.keyboard.press('Meta+d')
  await page.keyboard.press('Meta+d')
  const rows = page.locator('.tree-content > div > .layer-row .layer-name')
  await expect(rows).toHaveText(['Pricing card', 'Pricing card copy', 'Pricing card copy copy'])
  for (const index of [1, 2]) {
    await rows.nth(index).dblclick()
    await page.locator('.tree input').fill('Pricing card')
    await page.locator('.tree input').press('Enter')
  }
  await expect(rows).toHaveText(['Pricing card', 'Pricing card', 'Pricing card'])
  await rows.nth(0).click()
  await rows.nth(1).click({ modifiers: ['Shift'] })
  await rows.nth(2).click({ modifiers: ['Shift'] })
  const menu = page.locator('.download-menu')
  async function save(label: string) {
    const download = page.waitForEvent('download')
    await menu.getByRole('button', { name: label }).click()
    const file = await download
    await expect(menu).toHaveCount(0)
    const path = info.outputPath(file.suggestedFilename())
    await file.saveAs(path)
    return { name: file.suggestedFilename(), files: unzipSync(await readFile(path)) }
  }

  await rows.nth(1).click({ button: 'right' })
  await expect(menu.locator('strong')).toHaveText('3 layers')
  await expect(page.locator('.tree .chosen')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Export 3 layers', exact: true }).click()
  await expect(menu.getByRole('button', { name: 'PNG 2×' })).toContainText('ZIP of 3')
  const pngs = await save('PNG 2×')
  expect(pngs.name).toBe('Pricing card 3 layers PNG 2x.zip')
  expect(Object.keys(pngs.files).sort()).toEqual(['Pricing card 2@2x.png', 'Pricing card 3@2x.png', 'Pricing card@2x.png'])
  for (const png of Object.values(pngs.files)) expect((await sharp(png).metadata()).width).toBe(840)

  await rows.nth(0).click()
  await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
  await expect(menu.locator('strong')).toHaveText('Pricing card')
  await menu.getByLabel('All artboards in this file').check()
  await expect(menu.locator('strong')).toHaveText('All artboards (3)')
  const bundle = await save('HTML + CSS')
  expect(bundle.name).toBe('Pricing card 3 layers HTML.zip')
  const pages = Object.keys(bundle.files).filter(path => path.endsWith('index.html')).sort()
  expect(pages).toEqual(['Pricing card 2/index.html', 'Pricing card 3/index.html', 'Pricing card/index.html'])
  for (const path of pages) {
    expect(new TextDecoder().decode(bundle.files[path])).toContain('Studio Pro')
    expect(bundle.files[path.replace('index.html', 'fonts/fonts.css')]).toBeDefined()
  }
})

test('underline and strikethrough styles round-trip from the inspector to canvas, ZIP and HTML', async ({ studio: page }, info) => {
  await open(page, true)
  const price = page.locator('.plane').getByText('$24')
  await price.click()
  const underline = page.getByTitle(/^Underline \(/)
  const strike = page.getByTitle(/^Strikethrough \(/)
  const before = await price.evaluate(node => getComputedStyle(node).textDecoration)
  await underline.click()
  await expect(underline).toHaveAttribute('aria-pressed', 'true')
  await expect(price).toHaveCSS('text-decoration', before.replace(/^none/, 'underline'))
  await strike.click()
  await expect(price).toHaveCSS('text-decoration-line', 'underline line-through')
  await underline.click()
  await expect(price).toHaveCSS('text-decoration-line', 'line-through')
  await underline.click()
  await page.getByText('Line style', { exact: true }).click()
  await page.getByLabel('Style', { exact: true }).selectOption('wavy')
  const lineColor = page.locator('label.color', { hasText: 'Line color' }).locator('input.hex')
  await lineColor.fill('#ff0000')
  await lineColor.press('Enter')
  await setNumber(page, 'Thickness', 2)
  await setNumber(page, 'Offset', 3)
  const expected = {
    'text-decoration-line': 'underline line-through', 'text-decoration-style': 'wavy',
    'text-decoration-color': 'rgb(255, 0, 0)', 'text-decoration-thickness': '2px', 'text-underline-offset': '3px',
  }
  for (const [name, value] of Object.entries(expected)) await expect(price).toHaveCSS(name, value)
  await expect(page.getByRole('status')).toHaveText('Saved')

  await page.locator('.tree').getByText('Pricing card').click()
  await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'HTML + CSS' }).click()
  const zip = unzipSync(await readFile(await (await download).path()))
  const html = new TextDecoder().decode(zip['index.html'])
  const offline = await page.context().newPage()
  await offline.setContent(html)
  const exported = offline.getByText('$24')
  for (const [name, value] of Object.entries(expected)) await expect(exported).toHaveCSS(name, value)
  const imported = importHtml(await exported.evaluate(node => node.outerHTML))
  expect(imported.warnings.filter(warning => /decoration|underline/.test(`${warning.property} ${warning.message}`))).toEqual([])
  const [wrapper] = imported.layers
  const layer = wrapper?.kind === 'frame' ? wrapper.children[0] : wrapper
  expect(layer).toMatchObject({
    kind: 'text', text: '$24', decoration: 'underline line-through', decorationStyle: 'wavy',
    decorationColor: '#ff0000', decorationThickness: 2, underlineOffset: 3,
  })
  await offline.close()

  await price.click()
  await page.getByText('Line style', { exact: true }).click()
  const thickness = page.getByRole('spinbutton', { name: 'Thickness', exact: true })
  await thickness.fill('')
  await thickness.press('Enter')
  await expect(thickness).toHaveValue('')
  await expect(price).toHaveCSS('text-decoration-thickness', 'auto')
  await page.getByRole('button', { name: 'Use text color' }).click()
  await expect(price).toHaveCSS('text-decoration-color', await price.evaluate(node => getComputedStyle(node).color))
  await page.keyboard.press('Meta+z')
  await expect(price).toHaveCSS('text-decoration-color', 'rgb(255, 0, 0)')
})

test('copy a selection as HTML that looks the same in a blank page, with classes and embedded images', async ({ studio: page }, info) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  const menu = page.locator('.download-menu')
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  const text = plane.getByText('Start free trial', { exact: true })
  const box = await rect(text.locator('..'))
  const label = await rect(text)
  await page.locator('.tree').getByText('Primary button', { exact: true }).click()
  await page.getByRole('button', { name: 'Export Primary button', exact: true }).click()
  const download = page.waitForEvent('download')
  await menu.getByRole('button', { name: 'HTML + CSS' }).click()
  const zip = unzipSync(await readFile(await (await download).path()))
  for (const [name, content] of Object.entries(zip)) {
    if (!name.startsWith('fonts/')) continue
    await mkdir(dirname(info.outputPath('paste', name)), { recursive: true })
    await writeFile(info.outputPath('paste', name), content)
  }

  await page.keyboard.press('Meta+Alt+c')
  await expect(page.getByRole('alert')).toHaveText('Copied HTML for Primary button')
  await expect.poll(clipboard).toContain('Start free trial')
  const inline = await clipboard()
  expect(inline).toMatch(/^<div data-id="[^"]+" style="/)
  expect(inline).not.toContain('Studio Pro')
  await page.getByRole('button', { name: 'Export Primary button', exact: true }).click()
  await menu.getByLabel('Copy with CSS classes').check()
  await menu.getByRole('button', { name: /^Copy as HTML/ }).click()
  await expect.poll(clipboard).toMatch(/^<style>\n\.primary-button \{\n/)
  const classed = await clipboard()
  expect(classed).not.toContain('style="')

  for (const [name, html] of [['inline', inline], ['classes', classed]] as const) {
    const path = info.outputPath('paste', `${name}.html`)
    await writeFile(path, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fonts/fonts.css"><style>* { box-sizing: border-box; } body { margin: 0; }</style></head><body>${html}</body></html>`)
    const blank = await page.context().newPage()
    await blank.context().setOffline(true)
    await blank.goto(pathToFileURL(path).href)
    await blank.evaluate(() => document.fonts.ready)
    const pasted = blank.locator('body > div')
    const root = await rect(pasted)
    expect(root.width).toBeCloseTo(box.width, 1)
    expect(root.height).toBeCloseTo(box.height, 1)
    await expect(pasted).toHaveCSS('background-color', 'rgb(32, 32, 37)')
    await expect(pasted).toHaveCSS('border-radius', '12px')
    const pastedLabel = await rect(blank.getByText('Start free trial', { exact: true }))
    expect(pastedLabel.x - root.x).toBeCloseTo(label.x - box.x, 1)
    expect(pastedLabel.width).toBeCloseTo(label.width, 1)
    await blank.context().setOffline(false)
    await blank.close()
  }

  await page.locator('.tree').getByText('Cover image', { exact: true }).click()
  await page.keyboard.press('Meta+Alt+c')
  await expect.poll(clipboard).toMatch(/src="\/assets\/cover-[^"]+\.svg"/)
  await page.getByRole('button', { name: 'Export Cover image', exact: true }).click()
  await menu.getByLabel('Copy images as data URLs').check()
  await menu.getByRole('button', { name: /^Copy as HTML/ }).click()
  await expect.poll(clipboard).toContain('src="data:image/svg+xml')
})

test('italic, uppercase and a two-line clamp match on canvas, in PNG and in the ZIP', async ({ studio: page }, info) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  const title = plane.getByText('Studio Pro', { exact: true })
  await title.click()
  await page.getByLabel('Case', { exact: true }).selectOption('uppercase')
  await expect(title).toHaveCSS('text-transform', 'uppercase')

  const long = 'For creators and small teams who ship polished work every week, with room for reviews, handoff and the occasional rewrite.'
  await plane.getByText('For freelancers and small studios.').click()
  const content = page.getByLabel('Content', { exact: true })
  await content.fill(long)
  await content.press('Tab')
  const subtitle = plane.getByText(long)
  const italic = page.getByTitle(/^Italic \(/)
  await italic.click()
  await expect(subtitle).toHaveCSS('font-style', 'italic')
  await expect.poll(() => page.evaluate(() => [...document.fonts].some(face =>
    face.family.replace(/"/g, '') === 'Inter' && face.style === 'italic' && face.status === 'loaded'))).toBe(true)
  await pickFont(page, 'Manrope')
  await expect(subtitle).toHaveCSS('font-style', 'normal')
  await expect(page.getByTitle('Manrope has no italic', { exact: true })).toHaveAttribute('aria-pressed', 'true')
  await pickFont(page, 'Inter')
  await expect(subtitle).toHaveCSS('font-style', 'italic')

  const line = await subtitle.evaluate(node => parseFloat(getComputedStyle(node).lineHeight))
  expect((await rect(subtitle)).height).toBeGreaterThan(line * 2.5)
  await setNumber(page, 'Max lines', 2)
  await expect(subtitle).toHaveCSS('-webkit-line-clamp', '2')
  expect((await rect(subtitle)).height).toBeCloseTo(line * 2, 0)
  await expect(page.getByRole('status')).toHaveText('Saved')

  const card = await rect(page.locator('.plane > div'))
  const onCanvas = await Promise.all([title, subtitle].map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - card.x), y: Math.round(box.y - card.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  await page.locator('.tree').getByText('Pricing card').click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'card.png' : 'card.zip')
    await (await download).saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  const faces = new TextDecoder().decode(zip['fonts/fonts.css']).match(/font-family: "Inter"; font-style: \w+/g)
  expect(faces?.sort()).toEqual(['font-family: "Inter"; font-style: italic', 'font-family: "Inter"; font-style: normal'])
  for (const [name, content] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  const root = await rect(exported)
  const offTitle = offline.getByText('Studio Pro', { exact: true })
  const offSubtitle = offline.getByText(long)
  await expect(offTitle).toHaveCSS('text-transform', 'uppercase')
  await expect(offSubtitle).toHaveCSS('font-style', 'italic')
  await expect(offSubtitle).toHaveCSS('-webkit-line-clamp', '2')
  const offCanvas = await Promise.all([offTitle, offSubtitle].map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - root.x), y: Math.round(box.y - root.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  expect(offCanvas).toEqual(onCanvas)
  const reference = await exported.screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('alpha fills, gradient stops and text colors preview on canvas and match in PNG and the ZIP', async ({ studio: page }, info) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  const content = plane.locator(':scope > div > div')
  await page.locator('.tree').getByText('Content', { exact: true }).click()
  const fill = page.locator('label.color', { hasText: 'Fill' })
  await fill.locator('input.hex').fill('#2f5bea')
  await fill.locator('input.hex').press('Enter')
  const alpha = page.getByLabel('Fill alpha', { exact: true })
  await expect(alpha).toHaveValue('100')
  await alpha.fill('50')
  await alpha.press('Enter')
  await expect(content).toHaveCSS('background-color', 'rgba(47, 91, 234, 0.5)')
  await expect(fill.locator('input.hex')).toHaveValue('#2f5bea80')
  await expect(fill.locator('.swatch')).toHaveAttribute('style', /--swatch: #2f5bea80/)
  await page.keyboard.press('Meta+z')
  await expect(content).toHaveCSS('background-color', 'rgb(47, 91, 234)')
  await page.keyboard.press('Meta+Shift+z')
  await expect(content).toHaveCSS('background-color', 'rgba(47, 91, 234, 0.5)')

  await page.locator('.tree').getByText('Primary button', { exact: true }).click()
  await page.getByLabel('Background', { exact: true }).selectOption('gradient')
  await page.getByLabel('To alpha', { exact: true }).fill('0')
  await page.getByLabel('To alpha', { exact: true }).press('Enter')
  const button = plane.getByText('Start free trial', { exact: true }).locator('..')
  await expect(button).toHaveCSS('background-image', 'linear-gradient(135deg, rgb(32, 32, 37), rgba(159, 175, 254, 0))')
  await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')

  const title = plane.getByText('Studio Pro', { exact: true })
  await title.click()
  await page.getByLabel('Color alpha', { exact: true }).fill('60')
  await page.getByLabel('Color alpha', { exact: true }).press('Enter')
  await expect(title).toHaveCSS('color', 'rgba(32, 32, 37, 0.6)')
  await expect(page.getByRole('status')).toHaveText('Saved')

  await page.locator('.tree').getByText('Pricing card').click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'card.png' : 'card.zip')
    await (await download).saveAs(saved[label])
  }
  const padding = await pixel(saved['PNG 1×']!, 10, 158)
  for (const [channel, expected] of Object.entries({ r: 151, g: 173, b: 245, a: 255 })) {
    expect(Math.abs(padding[channel as keyof typeof padding] - expected), channel).toBeLessThanOrEqual(2)
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  await expect(offline.getByText('Studio Pro', { exact: true })).toHaveCSS('color', 'rgba(32, 32, 37, 0.6)')
  const reference = await offline.locator('body > div').screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('per-side padding, per-corner radius and per-side borders edit linked or split, and match in the ZIP and PNG', async ({ studio: page }, info) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const plane = page.locator('.plane')
  const content = plane.locator(':scope > div > div')
  const plan = plane.getByText('Studio Pro', { exact: true }).locator('..')
  const button = plane.getByText('Start free trial', { exact: true }).locator('..')
  const tree = page.locator('.tree')

  await tree.getByText('Content', { exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: 'Pad X', exact: true })).toHaveValue('32')
  const paddingSplit = page.getByRole('button', { name: 'Padding per side', exact: true })
  await paddingSplit.click()
  await expect(paddingSplit).toHaveAttribute('aria-pressed', 'true')
  await setNumber(page, 'Pad top', 8)
  await setNumber(page, 'Pad left', 48)
  await expect(content).toHaveCSS('padding', '8px 32px 32px 48px')
  await paddingSplit.click()
  await expect(content).toHaveCSS('padding', '8px 48px')
  await expect(page.getByRole('spinbutton', { name: 'Pad X', exact: true })).toHaveValue('48')
  await page.keyboard.press('Meta+z')
  await expect(content).toHaveCSS('padding', '8px 32px 32px 48px')
  await expect(page.getByRole('spinbutton', { name: 'Pad bottom', exact: true })).toHaveValue('32')

  await tree.getByText('Primary button', { exact: true }).click()
  await expect(page.getByRole('spinbutton', { name: 'Pad Y', exact: true })).toHaveValue('12')
  await page.getByRole('button', { name: 'Radius per corner', exact: true }).click()
  await setNumber(page, 'Radius top left', 0)
  await setNumber(page, 'Radius bottom right', 24)
  await expect(button).toHaveCSS('border-top-left-radius', '0px')
  await expect(button).toHaveCSS('border-top-right-radius', '12px')
  await expect(button).toHaveCSS('border-bottom-right-radius', '24px')

  await tree.getByText('Plan', { exact: true }).click()
  await page.getByRole('button', { name: 'Stroke per side', exact: true }).click()
  await setNumber(page, 'Stroke bottom', 2)
  await page.getByLabel('Border style', { exact: true }).selectOption('dashed')
  await expect(plan).toHaveCSS('border-bottom-width', '2px')
  await expect(plan).toHaveCSS('border-top-width', '0px')
  await expect(plan).toHaveCSS('border-bottom-style', 'dashed')
  await expect(page.getByRole('status')).toHaveText('Saved')

  const card = await rect(plane.locator(':scope > div'))
  const targets = (root: Page | Locator) => [root.getByText('Studio Pro', { exact: true }), root.getByText('$24', { exact: true }), root.getByText('Start free trial', { exact: true })]
  const local = async (items: Locator[], origin: { x: number; y: number }) => Promise.all(items.map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - origin.x), y: Math.round(box.y - origin.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  const onCanvas = await local([...targets(plane), plan, button], card)
  await tree.getByText('Pricing card').click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Pricing card', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'card.png' : 'card.zip')
    await (await download).saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  const offPlan = offline.getByText('Studio Pro', { exact: true }).locator('..')
  const offButton = offline.getByText('Start free trial', { exact: true }).locator('..')
  await expect(offPlan).toHaveCSS('border-bottom-style', 'dashed')
  await expect(offButton).toHaveCSS('border-bottom-right-radius', '24px')
  expect(await local([...targets(offline), offPlan, offButton], await rect(exported))).toEqual(onCanvas)
  const reference = await exported.screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('a max-width paragraph and a wrapping chip row match on canvas, in the ZIP and PNG, and the inspector and resize respect limits', async ({ studio: page }, info) => {
  const origin = new URL(page.url()).origin
  const letters = 'ABCDEFGHIJKL'.split('')
  const chip = (letter: string) => ({ ...newFrame(`Chip ${letter}`), layout: 'row' as const, width: 'fit' as const, height: 'fit' as const,
    padding: { top: 4, right: 12, bottom: 4, left: 12 }, radius: 12, fill: '#e8edff', children: [{ ...newText(letter, 13), name: 'Label' }] })
  const paragraph = { ...newText('Max width keeps a long line of body copy readable on a wide page, so it stops growing at 560 pixels while the page keeps going.', 16),
    name: 'Paragraph', width: 'fill' as const, maxW: 560 }
  const chips = { ...newFrame('Chips'), layout: 'row' as const, w: 360, height: 'fit' as const, wrap: true, gap: 8, transparent: true, children: letters.map(chip) }
  const sheet = { ...newFrame('Page'), layout: 'column' as const, w: 800, height: 'fit' as const, padding: 24, gap: 24, fill: '#ffffff', children: [paragraph, chips] }
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Limits', document }),
    })
    return (await response.json()).id
  }, { version: formatVersion, layers: [sheet] })
  await page.goto(`${origin}/#file/${id}`)
  const plane = page.locator('.plane')
  await expect(plane.locator(':scope > div')).toBeVisible()
  await page.getByTitle('Actual size', { exact: true }).click()
  await page.evaluate(() => document.fonts.ready)
  const tree = page.locator('.tree')
  const text = plane.getByText('Max width keeps', { exact: false })
  const labels = (root: Page | Locator) => letters.map(letter => root.getByText(letter, { exact: true }))
  const lines = async (root: Page | Locator) => [...new Set(await Promise.all(labels(root).map(async label => Math.round((await rect(label)).y))))].sort((a, b) => a - b)

  expect(Math.round((await rect(text)).width)).toBe(560)
  expect(await lines(plane)).toHaveLength(2)

  await tree.getByText('Chips', { exact: true }).click()
  await expect(page.getByLabel('Wrap', { exact: true })).toHaveValue('wrap')
  await expect(page.getByRole('spinbutton', { name: 'Row gap', exact: true })).toHaveAttribute('placeholder', 'Gap')
  await setNumber(page, 'Row gap', 4)
  const [top, bottom] = await lines(plane)
  const chipHeight = Math.round((await rect(plane.getByText('A', { exact: true }).locator('..'))).height)
  expect(bottom! - top!).toBe(chipHeight + 4)
  await page.getByLabel('Wrap', { exact: true }).selectOption('none')
  await expect.poll(() => lines(plane)).toHaveLength(1)
  await expect(page.getByRole('spinbutton', { name: 'Row gap', exact: true })).toHaveCount(0)
  await page.keyboard.press('Meta+z')
  await expect.poll(() => lines(plane)).toHaveLength(2)

  await tree.getByText('Paragraph', { exact: true }).click()
  const maxW = page.getByRole('spinbutton', { name: 'Max W', exact: true })
  await expect(maxW).toHaveValue('560')
  await expect(maxW).toHaveAttribute('placeholder', 'None')
  await maxW.fill('')
  await maxW.press('Enter')
  await expect.poll(async () => Math.round((await rect(text)).width)).toBe(752)
  await page.keyboard.press('Meta+z')
  await expect.poll(async () => Math.round((await rect(text)).width)).toBe(560)
  await expect(maxW).toHaveValue('560')

  await tree.getByText('Page', { exact: true }).click()
  await setNumber(page, 'Min W', 700)
  const corner = await rect(page.locator('[data-handle="se"]'))
  await drag(page, corner.x + 4, corner.y + 4, -200, 0)
  await expect(page.getByRole('spinbutton', { name: 'W', exact: true })).toHaveValue('700')
  expect(Math.round((await rect(plane.locator(':scope > div'))).width)).toBe(700)
  await expect(page.getByRole('status')).toHaveText('Saved')

  const card = await rect(plane.locator(':scope > div'))
  const local = async (items: Locator[], origin: { x: number; y: number }) => Promise.all(items.map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - origin.x), y: Math.round(box.y - origin.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  const onCanvas = await local([text, ...labels(plane)], card)
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Page', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'page.png' : 'page.zip')
    await (await download).saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  const offText = offline.getByText('Max width keeps', { exact: false })
  await expect(offText).toHaveCSS('max-width', '560px')
  await expect(offline.getByText('A', { exact: true }).locator('../..')).toHaveCSS('flex-wrap', 'wrap')
  expect(await lines(offline)).toHaveLength(2)
  expect(await local([offText, ...labels(offline)], await rect(exported))).toEqual(onCanvas)
  const reference = await exported.screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('an absolute badge keeps its corner as the row reflows, drags without reordering, and a frame with clip off shows a shadow, matching the ZIP and PNG', async ({ studio: page }, info) => {
  const origin = new URL(page.url()).origin
  const avatar = (letter: string) => ({ ...newFrame(`Avatar ${letter}`), layout: 'column' as const, w: 40, h: 40, radius: 20, fill: '#dfe7fd',
    align: 'center' as const, justify: 'center' as const, clip: false, children: [{ ...newText(letter, 14), name: `Initial ${letter}` }] as Layer[] })
  const badge = { ...newRect(), name: 'Badge', position: 'absolute' as const, right: -4, y: -4, w: 24, h: 24, radius: 12, fill: '#e5484d', stroke: 2, border: '#ffffff' }
  const [a, b, c] = ['A', 'B', 'C'].map(avatar)
  b!.children.push(badge)
  const avatars = { ...newFrame('Avatars'), layout: 'row' as const, width: 'fit' as const, height: 'fit' as const, gap: 12, transparent: true, children: [a!, b!, c!] }
  const card = { ...newRect(), name: 'Card', width: 'fill' as const, h: 60, fill: '#ffffff', shadow: { x: 0, y: 16, blur: 12, spread: 0, color: '#000000', opacity: .5 } }
  const panel = { ...newFrame('Panel'), layout: 'column' as const, w: 200, h: 60, fill: '#f4f5f7', children: [card] }
  const sheet = { ...newFrame('Page'), layout: 'column' as const, w: 480, height: 'fit' as const, padding: 32, gap: 32, fill: '#ffffff', children: [avatars, panel] }
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Badges', document }) })
    return (await response.json()).id
  }, { version: formatVersion, layers: [sheet] })
  await page.goto(`${origin}/#file/${id}`)
  const plane = page.locator('.plane')
  await expect(plane.locator(':scope > div')).toBeVisible()
  await page.getByTitle('Actual size', { exact: true }).click()
  await page.evaluate(() => document.fonts.ready)
  const tree = page.locator('.tree')
  const node = (root: Page | Locator, layer: { id: string }) => root.locator(`[data-id="${layer.id}"]`)
  const corner = async () => {
    const [own, host] = await Promise.all([rect(node(plane, badge)), rect(node(plane, b!))])
    return { right: Math.round(host.x + host.width - own.x - own.width), top: Math.round(own.y - host.y) }
  }
  expect(await corner()).toEqual({ right: -4, top: -4 })

  const before = await rect(node(plane, b!))
  await tree.getByText('Avatars', { exact: true }).click()
  await setNumber(page, 'Gap', 24)
  await expect.poll(async () => Math.round((await rect(node(plane, b!))).x - before.x)).toBe(12)
  expect(await corner()).toEqual({ right: -4, top: -4 })
  await tree.getByText('Avatar B', { exact: true }).click()
  await setNumber(page, 'W', 64)
  await expect.poll(async () => Math.round((await rect(node(plane, b!))).width)).toBe(64)
  expect(await corner()).toEqual({ right: -4, top: -4 })

  await tree.getByText('Badge', { exact: true }).click()
  await expect(page.getByLabel('Position', { exact: true })).toHaveValue('absolute')
  await expect(page.getByLabel('Pin X', { exact: true })).toHaveValue('right')
  await expect(page.getByRole('spinbutton', { name: 'Right', exact: true })).toHaveValue('-4')
  const start = await rect(node(plane, badge))
  await page.keyboard.down('Alt')
  await drag(page, start.x + 12, start.y + 12, -20, 10)
  await page.keyboard.up('Alt')
  await expect(page.getByRole('spinbutton', { name: 'Right', exact: true })).toHaveValue('16')
  await expect(page.getByRole('spinbutton', { name: 'Y', exact: true })).toHaveValue('6')
  expect(await corner()).toEqual({ right: 16, top: 6 })
  expect(await node(plane, b!).locator(':scope > [data-id]').evaluateAll(items => items.map(item => item.getAttribute('data-id'))))
    .toEqual([b!.children[0]!.id, badge.id])
  await page.getByLabel('Pin X', { exact: true }).selectOption('left')
  await expect(page.getByRole('spinbutton', { name: 'X', exact: true })).toHaveValue('24')
  expect(await corner()).toEqual({ right: 16, top: 6 })

  await tree.getByText('Initial A', { exact: true }).click()
  const whole = async (item: Locator) => Object.values(await rect(item)).map(Math.round)
  const flowing = await whole(node(plane, a!.children[0]!))
  await page.getByLabel('Position', { exact: true }).selectOption('absolute')
  await expect(page.getByRole('spinbutton', { name: 'X', exact: true })).toBeVisible()
  expect(await whole(node(plane, a!.children[0]!))).toEqual(flowing)
  await page.getByLabel('Position', { exact: true }).selectOption('flow')
  await expect(page.getByRole('spinbutton', { name: 'X', exact: true })).toHaveCount(0)

  const shade = async (target: Page) => {
    const box = await rect(target === page ? node(plane, panel) : node(target, panel))
    const shot = await target.screenshot({ clip: { x: box.x + 40, y: box.y + box.height + 2, width: box.width - 80, height: 12 } })
    const { channels } = await sharp(shot).stats()
    return Math.round(channels[0]!.mean)
  }
  expect(await shade(page)).toBe(255)
  await tree.getByText('Panel', { exact: true }).click()
  await expect(page.getByLabel('Overflow', { exact: true })).toHaveValue('clip')
  await page.getByLabel('Overflow', { exact: true }).selectOption('visible')
  await expect(node(plane, panel)).toHaveCSS('overflow', 'visible')
  expect(await shade(page)).toBeLessThan(230)
  await expect(page.getByRole('status')).toHaveText('Saved')

  const frame = await rect(plane.locator(':scope > div'))
  const local = async (items: Locator[], at: { x: number; y: number }) => Promise.all(items.map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - at.x), y: Math.round(box.y - at.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  const targets = (root: Page | Locator) => [badge, a!, b!, c!, card].map(layer => node(root, layer))
  const onCanvas = await local(targets(plane), frame)
  await tree.getByText('Page', { exact: true }).click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Page', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'page.png' : 'page.zip')
    await (await download).saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  expect(await local(targets(offline), await rect(exported))).toEqual(onCanvas)
  expect(await shade(offline)).toBeLessThan(230)
  const reference = await exported.screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('an image takes a radius, border and focal point from the inspector, renders round on canvas, and matches in the ZIP and PNG', async ({ studio: page }, info) => {
  const origin = new URL(page.url()).origin
  const avatar = { ...newImage('sunset'), name: 'Avatar', w: 96, h: 96 }
  const banner = { ...newImage('sunset'), name: 'Banner', w: 240, h: 80 }
  const sheet = { ...newFrame('Page'), layout: 'column' as const, w: 360, height: 'fit' as const, padding: 24, gap: 16, fill: '#ffffff', children: [avatar, banner] }
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Images', document }) })
    return (await response.json()).id
  }, { version: formatVersion, layers: [sheet] })
  await page.goto(`${origin}/#file/${id}`)
  const plane = page.locator('.plane')
  await expect(plane.locator(':scope > div')).toBeVisible()
  await page.getByTitle('Actual size', { exact: true }).click()
  const tree = page.locator('.tree')
  const node = (root: Page | Locator, layer: { id: string }) => root.locator(`[data-id="${layer.id}"]`)
  const corner = async (item: Locator) => {
    const { data, info: size } = await sharp(await item.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => data.subarray((y * size.width + x) * 3, (y * size.width + x) * 3 + 3)
    return { corner: [...at(1, 1)], center: [...at(size.width >> 1, size.height >> 1)] }
  }
  expect((await corner(node(plane, avatar))).corner).not.toEqual([255, 255, 255])

  await tree.getByText('Avatar', { exact: true }).click()
  await setNumber(page, 'Radius', 48)
  await setNumber(page, 'Stroke', 3)
  await page.getByLabel('Border style', { exact: true }).selectOption('dashed')
  await expect(node(plane, avatar)).toHaveCSS('border-radius', '48px')
  await expect(node(plane, avatar)).toHaveCSS('border-top-width', '3px')
  await expect(node(plane, avatar)).toHaveCSS('border-top-style', 'dashed')
  const round = await corner(node(plane, avatar))
  expect(round.corner).toEqual([255, 255, 255])
  expect(round.center).not.toEqual([255, 255, 255])

  await tree.getByText('Banner', { exact: true }).click()
  const center = page.getByRole('button', { name: 'Image position center', exact: true })
  await expect(center).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Image position top left', exact: true }).click()
  await expect(node(plane, banner)).toHaveCSS('object-position', '0% 0%')
  await expect(center).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Meta+z')
  await expect(node(plane, banner)).toHaveCSS('object-position', '50% 50%')
  await page.getByRole('button', { name: 'Image position bottom right', exact: true }).click()
  await expect(node(plane, banner)).toHaveCSS('object-position', '100% 100%')
  await expect(page.getByRole('status')).toHaveText('Saved')

  const frame = await rect(plane.locator(':scope > div'))
  const local = async (items: Locator[], at: { x: number; y: number }) => Promise.all(items.map(async item => {
    const box = await rect(item)
    return { x: Math.round(box.x - at.x), y: Math.round(box.y - at.y), w: Math.round(box.width), h: Math.round(box.height) }
  }))
  const onCanvas = await local([node(plane, avatar), node(plane, banner)], frame)
  await tree.getByText('Page', { exact: true }).click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Page', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'PNG 1×' ? 'page.png' : 'page.zip')
    await (await download).saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  const exported = offline.locator('body > div')
  const [offAvatar, offBanner] = await exported.locator('img').all()
  await expect(offAvatar!).toHaveCSS('border-radius', '48px')
  await expect(offAvatar!).toHaveCSS('border-top-style', 'dashed')
  await expect(offBanner!).toHaveCSS('object-position', '100% 100%')
  expect(await local([offAvatar!, offBanner!], await rect(exported))).toEqual(onCanvas)
  expect((await corner(offAvatar!)).corner).toEqual([255, 255, 255])
  const reference = await exported.screenshot()
  const [png, shot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect([png!.info.width, png!.info.height]).toEqual([shot!.info.width, shot!.info.height])
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - shot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

async function fringe(input: string | Buffer) {
  const { data, info } = await sharp(input).flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true })
  let ink = 0, solid = 0
  for (let i = 0; i < data.length; i += info.channels) {
    const cover = (255 - data[i + 1]!) / (255 - 72)
    if (cover > .05) ink++
    if (cover > .95) solid++
  }
  return { ink, ratio: (ink - solid) / ink }
}

test('an icon layer recolors and restrokes from the inspector, stays vector at 400% and in 2x PNG, and exports as inline SVG', async ({ studio: page }, info) => {
  await open(page, true)
  await page.getByTitle('Actual size', { exact: true }).click()
  const card = await rect(page.locator('.plane > div'))
  await page.getByRole('button', { name: 'Icon', exact: true }).click()
  await page.mouse.click(card.x + card.width + 80, card.y + 40)
  await page.getByLabel('Search icons', { exact: true }).fill('bell')
  await page.getByRole('option', { name: 'Bell', exact: true }).click()
  const icon = page.locator('.plane [data-icon="Bell"]')
  await expect(icon.locator('svg')).toHaveCount(1)
  await setNumber(page, 'W', 96)
  await setNumber(page, 'H', 96)
  const color = page.locator('label.color', { hasText: 'Color' }).locator('input.hex')
  await color.fill('#e5484d')
  await color.press('Enter')
  await setNumber(page, 'Stroke width', 1.5)
  await expect(icon.locator('svg')).toHaveAttribute('stroke', '#e5484d')
  await expect(icon.locator('svg')).toHaveAttribute('stroke-width', '1.5')
  await page.keyboard.press('Meta+z')
  await expect(icon.locator('svg')).toHaveAttribute('stroke-width', '2')
  await page.keyboard.press('Meta+Shift+z')
  await expect(icon.locator('svg')).toHaveAttribute('stroke-width', '1.5')
  await expect(page.getByRole('status')).toHaveText('Saved')

  await page.keyboard.press('Escape')
  const actual = await fringe(await icon.screenshot())
  const center = await rect(icon)
  await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -180 * Math.log(4))
  await page.keyboard.up('Control')
  await expect(page.getByTitle('Actual size', { exact: true })).toHaveText('400%')
  expect((await rect(icon)).width).toBeCloseTo(384, 0)
  const zoomed = await fringe(await icon.screenshot())
  expect(zoomed.ink).toBeGreaterThan(actual.ink * 12)
  expect(zoomed.ratio).toBeLessThan(actual.ratio * .5)
  await page.getByTitle('Actual size', { exact: true }).click()

  await page.locator('.tree').getByText('Icon', { exact: true }).click()
  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'PNG 2×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Icon', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    saved[label] = info.outputPath(label === 'HTML + CSS' ? 'icon.zip' : label === 'PNG 1×' ? 'icon.png' : 'icon@2x.png')
    await (await download).saveAs(saved[label])
  }
  const [one, two] = await Promise.all([saved['PNG 1×']!, saved['PNG 2×']!].map(async path => ({ meta: await sharp(path).metadata(), ...await fringe(path) })))
  expect([one!.meta.width, two!.meta.width]).toEqual([96, 192])
  expect(two!.ink).toBeGreaterThan(one!.ink * 3)
  expect(two!.ratio).toBeLessThan(one!.ratio * .75)
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  const html = new TextDecoder().decode(zip['index.html'])
  expect(html).toMatch(/<svg[^>]*stroke="#e5484d"[^>]*>/)
  expect(html).toContain('stroke-width="1.5"')
  expect(Object.keys(zip)).toContain('images/Lucide-LICENSE.txt')
  for (const [name, data] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  const exported = await rect(offline.locator('body > div svg'))
  expect([Math.round(exported.width), Math.round(exported.height)]).toEqual([96, 96])
  const shot = await fringe(await offline.locator('body > div').screenshot())
  expect(Math.abs(shot.ink - one!.ink)).toBeLessThan(one!.ink * .05)
  await offline.context().setOffline(false)
  await offline.close()
})

test('the weight range and presets follow the font, and a font switch clamps in one undo step', async ({ studio: page }) => {
  await open(page, true)
  const price = page.locator('.plane').getByText('$24')
  await price.click()
  const weight = page.getByRole('spinbutton', { name: 'Weight', exact: true })
  const named = page.getByLabel('Weight name', { exact: true })
  await expect(named.locator('option:checked')).toHaveText('Semibold 600')
  await setNumber(page, 'Weight', 650)
  await expect(named.locator('option:checked')).toHaveText('Custom 650')
  await expect(named.locator('option:not([disabled])')).toHaveText([
    'Thin 100', 'ExtraLight 200', 'Light 300', 'Regular 400', 'Medium 500', 'Semibold 600', 'Bold 700', 'ExtraBold 800', 'Black 900'])
  await named.selectOption('900')
  await expect(price).toHaveCSS('font-weight', '900')
  await expect(named.locator('option:checked')).toHaveText('Black 900')

  await pickFont(page, 'Lora')
  await expect(weight).toHaveValue('700')
  await expect(weight).toHaveAttribute('min', '400')
  await expect(weight).toHaveAttribute('max', '700')
  await expect(price).toHaveCSS('font-weight', '700')
  await expect(named.locator('option')).toHaveText(['Regular 400', 'Medium 500', 'Semibold 600', 'Bold 700'])
  await setNumber(page, 'Weight', 950)
  await expect(weight).toHaveValue('700')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+z')
  await expect(price).toHaveCSS('font-family', 'Inter, sans-serif')
  await expect(price).toHaveCSS('font-weight', '900')
  await pickFont(page, 'DM Sans')
  await expect(weight).toHaveAttribute('max', '1000')
  await named.selectOption('1000')
  await expect(price).toHaveCSS('font-weight', '1000')
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('the font picker searches and previews in each face without touching undo, then commits one step', async ({ studio: page }) => {
  await open(page, true)
  const price = page.locator('.plane').getByText('$24')
  await price.click()
  await setNumber(page, 'Size', 50)
  const picker = page.getByLabel('Font', { exact: true })
  await expect(picker).toHaveText('Inter')
  await expect(picker).toHaveCSS('font-family', 'Inter, sans-serif')
  await picker.click()
  const list = page.getByRole('listbox', { name: 'Fonts' })
  const search = page.getByLabel('Search fonts', { exact: true })
  await expect(search).toBeFocused()
  await expect(list.getByRole('group')).toHaveCount(4)
  await expect(list.locator('.font-group')).toHaveText(['Sans serif', 'Serif', 'Display', 'Monospace'])
  await expect(list.getByRole('option')).toHaveCount(fontFamilies.length)
  await expect(list.getByRole('option', { name: 'Fraunces', exact: true })).toHaveCSS('font-family', 'Fraunces, serif')
  await search.fill('mono')
  await expect(list.getByRole('option')).toHaveText(['Geist Mono', 'JetBrains Mono'])
  await search.press('ArrowDown')
  await expect(price).toHaveCSS('font-family', '"Geist Mono", monospace')
  await search.press('ArrowDown')
  await expect(price).toHaveCSS('font-family', '"JetBrains Mono", monospace')
  await search.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(price).toHaveCSS('font-family', 'Inter, sans-serif')

  await picker.click()
  await list.getByRole('option', { name: 'Fraunces', exact: true }).hover()
  await expect(price).toHaveCSS('font-family', 'Fraunces, serif')
  await list.getByRole('option', { name: 'Lora', exact: true }).hover()
  await expect(price).toHaveCSS('font-family', 'Lora, serif')
  await page.mouse.move(10, 10)
  await expect(price).toHaveCSS('font-family', 'Inter, sans-serif')
  await list.getByRole('option', { name: 'Playfair Display', exact: true }).click()
  await expect(list).toHaveCount(0)
  await expect(price).toHaveCSS('font-family', '"Playfair Display", serif')
  await expect(picker).toHaveText('Playfair Display')
  await page.keyboard.press('Meta+z')
  await expect(price).toHaveCSS('font-family', 'Inter, sans-serif')
  await expect(price).toHaveCSS('font-size', '50px')
  await page.keyboard.press('Meta+z')
  await expect(price).not.toHaveCSS('font-size', '50px')

  await page.keyboard.press('Meta+Shift+z')
  await picker.click()
  await search.fill('jakarta')
  await search.press('Enter')
  await expect(price).toHaveCSS('font-family', '"Plus Jakarta Sans", sans-serif')
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('text shortcuts style the selected text and the text being edited, with hints in tooltips', async ({ studio: page }) => {
  await open(page, true)
  const plane = page.locator('.plane')
  const price = plane.getByText('$24')
  await price.click()
  await expect(page.getByTitle(/^Underline \((⌘U|Ctrl\+U)\)$/)).toBeVisible()
  await expect(page.getByTitle(/^Italic \((⌘I|Ctrl\+I)\)$/)).toBeVisible()
  await page.keyboard.press('Meta+U')
  await expect(price).toHaveCSS('text-decoration-line', 'underline')
  await page.keyboard.press('Meta+Shift+X')
  await expect(price).toHaveCSS('text-decoration-line', 'underline line-through')
  await page.keyboard.press('Meta+U')
  await expect(price).toHaveCSS('text-decoration-line', 'line-through')
  const weight = Number(await price.evaluate(node => getComputedStyle(node).fontWeight))
  await page.keyboard.press('Meta+B')
  await expect(price).toHaveCSS('font-weight', weight >= 600 ? '400' : '700')
  await page.keyboard.press('Meta+B')
  await expect(price).toHaveCSS('font-weight', weight >= 600 ? '700' : '400')
  await page.keyboard.press('Meta+I')
  await expect(price).toHaveCSS('font-style', 'italic')
  const size = parseFloat(await price.evaluate(node => getComputedStyle(node).fontSize))
  await page.keyboard.press('Meta+Shift+Period')
  await expect(price).toHaveCSS('font-size', `${size + 1}px`)
  await page.keyboard.press('Meta+Shift+Comma')
  await page.keyboard.press('Meta+Shift+Comma')
  await expect(price).toHaveCSS('font-size', `${size - 1}px`)
  for (const [key, align] of [['T', 'center'], ['R', 'right'], ['L', 'left']]) {
    await page.keyboard.press(`Meta+Alt+Key${key}`)
    await expect(price).toHaveCSS('text-align', align!)
  }
  await page.keyboard.press('Meta+z')
  await expect(price).toHaveCSS('text-align', 'right')

  await price.dblclick()
  const editor = plane.locator('[contenteditable]')
  await expect(editor).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' off')
  await page.keyboard.press('Meta+U')
  await expect(editor).toHaveCSS('text-decoration-line', 'underline line-through')
  await expect(editor).toBeFocused()
  await page.keyboard.press('Meta+I')
  await expect(editor).toHaveCSS('font-style', 'normal')
  await page.keyboard.insertText('!')
  await page.keyboard.press('Meta+Enter')
  const edited = plane.getByText('$24 off!')
  await expect(edited).toHaveCSS('text-decoration-line', 'underline line-through')
  await expect(edited).toHaveCSS('font-style', 'normal')
  await page.getByRole('spinbutton', { name: 'Size', exact: true }).focus()
  await page.keyboard.press('Meta+U')
  await expect(edited).toHaveCSS('text-decoration-line', 'underline line-through')
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('inspector fields preview while typing and scrubbing, and undo as one step', async ({ studio: page }) => {
  await open(page, true)
  const card = page.locator('.plane > div')
  await page.locator('.tree').getByText('Pricing card').click()
  const width = page.getByRole('spinbutton', { name: 'W', exact: true })
  await width.fill('')
  await width.pressSequentially('380')
  await expect(width).toBeFocused()
  await expect(card).toHaveCSS('width', '380px')
  await width.press('ArrowUp')
  await expect(card).toHaveCSS('width', '381px')
  await width.press('Shift+ArrowUp')
  await expect(card).toHaveCSS('width', '391px')
  await width.press('Enter')
  await page.keyboard.press('Meta+z')
  await expect(card).toHaveCSS('width', '420px')
  await page.keyboard.press('Meta+Shift+z')
  await expect(card).toHaveCSS('width', '391px')
  await width.fill('500')
  await expect(card).toHaveCSS('width', '500px')
  await width.press('Escape')
  await expect(card).toHaveCSS('width', '391px')
  const label = await rect(page.locator('.scrub').filter({ hasText: /^W$/ }))
  await drag(page, label.x + 4, label.y + label.height / 2, 30, 0)
  await expect(card).toHaveCSS('width', '406px')
  await page.keyboard.press('Meta+z')
  await expect(card).toHaveCSS('width', '391px')
  const price = page.locator('.plane').getByText('$24')
  await price.click()
  const content = page.getByLabel('Content', { exact: true })
  await content.fill('$29')
  await expect(content).toBeFocused()
  await expect(price).toHaveCount(0)
  await expect(page.locator('.plane').getByText('$29')).toBeVisible()
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('dragging an auto layout child follows the pointer and can leave its frame', async ({ studio: page }) => {
  await open(page, true)
  const plane = page.locator('.plane')
  const price = plane.getByText('$24')
  const feature = plane.getByText('Priority support')
  const start = await rect(price)
  const card = await rect(page.locator('.plane > div'))
  await page.mouse.move(start.x + 10, start.y + 10)
  await page.mouse.down()
  const below = await rect(feature)
  await page.mouse.move(start.x + 40, below.y + below.height / 2 + 2, { steps: 8 })
  const ghost = await rect(page.locator('.ghost'))
  expect(ghost.x).toBeCloseTo(start.x + 30, 0)
  expect(ghost.y).toBeCloseTo(start.y + below.y + below.height / 2 + 2 - start.y - 10, 0)
  await expect(page.locator('.slot')).toHaveCount(1)
  await expect(page.locator('.drop-target')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.ghost')).toHaveCount(0)
  expect(await rect(price)).toEqual(start)
  await page.keyboard.down('Alt')
  await drag(page, start.x + 10, start.y + 10, card.x + card.width + 120 - start.x, 0)
  await page.keyboard.up('Alt')
  await expect(page.locator('.plane > [data-id]')).toHaveCount(2)
  const dropped = await rect(price)
  expect(dropped.x).toBeCloseTo(card.x + card.width + 120, 0)
  expect(dropped.y).toBeCloseTo(start.y, 0)
  await expect(page.locator('.tree .chosen .layer-name')).toHaveText('Amount')
  await page.keyboard.press('Meta+z')
  await expect(page.locator('.plane > [data-id]')).toHaveCount(1)
  expect(await rect(price)).toEqual(start)
  await expect(page.getByRole('status')).toHaveText('Saved')
})

test('rich text runs wrap identically on canvas, in the offline ZIP and in the PNG', async ({ studio: page }, info) => {
  const origin = new URL(page.url()).origin
  const sheet = { ...newFrame('Rich text'), layout: 'column' as const, w: 360, h: 320, padding: 24, gap: 16 }
  const { layers, warnings } = importHtml('<p style="width:300px">By continuing you agree to our <u>Terms of Service</u> and <a href="https://example.com/privacy" style="color:#1f4fd1">Privacy Policy</a>, which explain how we use data.</p>' +
    '<p style="width:300px;font-size:18px">Set in <span style="font-family:Lora;font-style:italic">Lora italic</span> with <strong>bold</strong>, <s>struck</s> and <code>mono code</code> runs that wrap.</p>')
  expect(warnings).toEqual([])
  sheet.children = layers
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Rich text', document }),
    })
    return (await response.json()).id
  }, { version: formatVersion, layers: [sheet] })
  await page.goto(`${origin}/#file/${id}`)
  const frame = page.locator('.plane > div')
  await expect(frame).toBeVisible()
  await page.getByTitle('Actual size', { exact: true }).click()
  await page.evaluate(() => document.fonts.ready)
  const lines = (root: Element) => Array.from(root.querySelectorAll('span, a'), span => {
    const origin = root.getBoundingClientRect()
    return { text: span.textContent, rects: Array.from(span.getClientRects(), r => [r.x - origin.x, r.y - origin.y, r.width].map(Math.round)) }
  })
  const onCanvas = await frame.evaluate(lines)
  expect(onCanvas.find(run => run.text === 'Terms of Service')?.rects.length).toBeGreaterThan(0)
  expect(new Set(onCanvas.flatMap(run => run.rects.map(rect => rect[1]))).size).toBeGreaterThan(4)
  await expect(page.locator('.plane').getByText('Terms of Service')).toHaveCSS('text-decoration-line', 'underline')
  await expect(page.locator('.plane').getByText('Privacy Policy')).toHaveCSS('color', 'rgb(31, 79, 209)')

  const saved: Record<string, string> = {}
  for (const label of ['PNG 1×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export Rich text', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: label }).click()
    const file = await download
    saved[label] = info.outputPath(file.suggestedFilename())
    await file.saveAs(saved[label])
  }
  const zip = unzipSync(await readFile(saved['HTML + CSS']!))
  const css = new TextDecoder().decode(zip['fonts/fonts.css'])
  expect(css).toMatch(/font-family: "Lora"; font-style: italic/)
  expect(css).toMatch(/font-family: "JetBrains Mono"; font-style: normal/)
  expect(new TextDecoder().decode(zip['index.html'])).toContain('<a href="https://example.com/privacy"')
  for (const [name, content] of Object.entries(zip)) {
    const target = info.outputPath('unpacked', name)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
  const offline = await page.context().newPage()
  await offline.context().setOffline(true)
  await offline.goto(pathToFileURL(info.outputPath('unpacked', 'index.html')).href)
  await offline.evaluate(() => document.fonts.ready)
  const exported = offline.locator('body > div')
  expect(await exported.evaluate(lines)).toEqual(onCanvas)
  const reference = await exported.screenshot()
  const [png, zipShot] = await Promise.all([saved['PNG 1×']!, reference].map(input =>
    sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true })))
  expect(png!.info.width).toBe(zipShot!.info.width)
  expect(png!.info.height).toBe(zipShot!.info.height)
  let difference = 0
  for (let i = 0; i < png!.data.length; i++) difference += Math.abs(png!.data[i]! - zipShot!.data[i]!)
  expect(difference / png!.data.length).toBeLessThan(1)
  await offline.context().setOffline(false)
  await offline.close()
})

test('select a word on canvas, Cmd+B bolds only that word, and undo reverts it in one step', async ({ studio: page }) => {
  await open(page, true)
  const plane = page.locator('.plane')
  const feature = plane.getByText('Priority support')
  await feature.dblclick()
  const editor = plane.locator('[contenteditable]')
  await expect(editor).toBeFocused()
  const select = (from: number, to: number) => editor.evaluate((node, [from, to]) => {
    const text = node.firstChild!
    const range = document.createRange()
    range.setStart(text, from!)
    range.setEnd(text, to!)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  }, [from, to])
  await select(0, 8)
  await page.keyboard.press('Meta+B')
  await expect(editor).toBeFocused()
  await expect(editor.locator('span').first()).toHaveText('Priority')
  await expect(editor.locator('span').first()).toHaveCSS('font-weight', '700')
  await expect(editor.locator('span').nth(1)).toHaveCSS('font-weight', '400')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.insertText('!')
  await page.keyboard.press('Meta+z')
  await expect(editor).toHaveText('Priority support, replies within 4 hours')
  await page.keyboard.press('Meta+z')
  await expect(editor.locator('span')).toHaveCount(0)
  await page.keyboard.press('Meta+Shift+z')
  await expect(editor.locator('span').first()).toHaveCSS('font-weight', '700')
  await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  const bold = plane.locator('span', { hasText: /^Priority$/ })
  await expect(bold).toHaveCSS('font-weight', '700')
  await expect(plane.getByText('Priority support')).toBeVisible()
  await expect(page.getByLabel('Content', { exact: true })).toHaveValue('Priority support, replies within 4 hours')
  await page.keyboard.press('Meta+z')
  await expect(bold).toHaveCount(0)
  await expect(plane.getByText('Priority support')).toHaveCSS('font-weight', '400')
  await page.keyboard.press('Meta+Shift+z')
  await expect(bold).toHaveCSS('font-weight', '700')

  await plane.getByText('Priority support').dblclick()
  await expect(editor).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('all day')
  await page.keyboard.press('Meta+Enter')
  await expect(page.getByLabel('Content', { exact: true })).toHaveValue('Priority support, replies within 4 hours\nall day')
  await expect(bold).toHaveCSS('font-weight', '700')
  await page.getByLabel('Content', { exact: true }).fill('Priority help, replies within 4 hours\nall day')
  await expect(bold).toHaveCSS('font-weight', '700')
  await expect(page.getByRole('status')).toHaveText('Saved')
})

async function openLargeFile(page: Page) {
  const layers = Array.from({ length: 80 }, (_, i) => {
    const board = { ...newFrame(`Page ${i + 1}`), layout: 'column' as const, x: i * 1560, w: 1440, h: 2400, padding: 24, gap: 12 }
    board.children = Array.from({ length: 40 }, (_, j) => {
      const card = { ...newFrame(`Card ${j + 1}`), layout: 'row' as const, w: 1392, h: 44, padding: 8, gap: 8 }
      card.children = Array.from({ length: 4 }, (_, k) => newText(`Item ${k + 1}`, 16))
      return card
    })
    return board
  })
  const origin = new URL(page.url()).origin
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Large file', document }),
    })
    return (await response.json()).id
  }, { version: formatVersion, layers })
  await page.goto(`${origin}/#file/${id}`)
  await expect(page.locator('.plane [data-id]')).toHaveCount(16080, { timeout: 20_000 })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metric = async (name: string) => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === name)?.value ?? 0
  return async function wheel(zoom: boolean, frames = 30) {
    const [script, layouts] = [await metric('ScriptDuration'), await metric('LayoutCount')]
    await page.evaluate(async ([zoom, frames]) => {
      const stage = document.querySelector('.stage')
      if (!stage) throw new Error('Missing canvas')
      const { x, y, width, height } = stage.getBoundingClientRect()
      for (let i = 0; i < frames; i++) {
        await new Promise(done => requestAnimationFrame(done))
        stage.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2,
          ctrlKey: zoom, deltaX: zoom ? 0 : 6, deltaY: zoom ? -4 : 10 }))
      }
      await new Promise(done => requestAnimationFrame(done))
    }, [zoom, frames] as const)
    return { scriptPerFrame: (await metric('ScriptDuration') - script) * 1000 / frames, layouts: await metric('LayoutCount') - layouts }
  }
}

test('panning and zooming a file with 80 artboards and 16,000 layers runs little script per frame', async ({ studio: page }) => {
  test.setTimeout(60_000)
  const wheel = await openLargeFile(page)
  const plane = page.locator('.plane')
  const before = await plane.getAttribute('style')
  expect((await wheel(false)).scriptPerFrame).toBeLessThan(25)
  const panned = await plane.getAttribute('style')
  expect(panned).not.toEqual(before)
  expect((await wheel(true)).scriptPerFrame).toBeLessThan(25)
  expect(await plane.getAttribute('style')).not.toEqual(panned)
})

test('with a frame selected on the canvas or in the layer panel, panning only moves the camera', async ({ studio: page }) => {
  test.setTimeout(60_000)
  const wheel = await openLargeFile(page)
  const studio = page.locator('.studio')
  await studio.evaluate(root => {
    const changed: string[] = []
    const camera = (node: Node) => node instanceof HTMLElement && node.matches('.stage, .plane, .ghosts, .overlay')
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes' && record.attributeName === 'style' && camera(record.target)) continue
        const node = record.target instanceof Element ? record.target : record.target.parentElement
        if (node?.closest('.ws-status')) continue
        changed.push(`${record.type} ${record.attributeName ?? ''} on ${node?.className || node?.tagName}`)
      }
    }).observe(root, { subtree: true, attributes: true, childList: true, characterData: true })
    Object.assign(window, { changed })
  })
  const changes = () => page.evaluate(() => (window as unknown as { changed: string[] }).changed.splice(0))
  await page.getByTitle('Fit selection (Shift+2)').click()
  for (const select of [
    () => page.locator('.frame-label').filter({ hasText: /^Page 1$/ }).click(),
    () => page.locator('.tree .layer-name').filter({ hasText: /^Card 3$/ }).first().click(),
  ]) {
    await select()
    await expect(page.locator('.selection .handle')).toHaveCount(8)
    await page.waitForTimeout(300)
    await changes()
    const { scriptPerFrame, layouts } = await wheel(false)
    expect(await changes()).toEqual([])
    expect(scriptPerFrame).toBeLessThan(25)
    expect(layouts).toBeLessThan(5)
  }
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  for (let i = 0; i < 6; i++) await wheel(true, 40)
  await expect(page.getByTitle('Actual size')).toHaveText('800%')
})

test('the layer tree unfolds to a canvas selection, folds, and dims and locks descendants', async ({ studio: page }) => {
  const text = (value: string) => ({ ...newText(value, 20), name: 'Text' })
  const frame = (name: string, children: ReturnType<typeof newFrame>['children']) =>
    ({ ...newFrame(name), layout: 'column' as const, width: 'fit' as const, height: 'fit' as const, padding: 12, children })
  const board = { ...newFrame('Board'), w: 600, h: 400 }
  board.children = [{ ...frame('Section', [frame('Group', [frame('Card', [text('Deep text')])]), text('Side note')]), x: 40, y: 40 }]
  const origin = new URL(page.url()).origin
  const id = await page.evaluate(async document => {
    const response = await fetch('/api/files', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nested', document }),
    })
    return (await response.json()).id
  }, { version: formatVersion, layers: [board] })
  await page.goto(`${origin}/#file/${id}`)
  const tree = page.locator('.tree')
  const row = (name: string) => tree.locator('.layer-row').filter({ has: page.getByText(name, { exact: true }) })
  await expect(row('Card')).toHaveCount(1)
  await expect(row('Deep text')).toHaveCount(0)

  await page.locator('.plane').getByText('Deep text', { exact: true }).click()
  await expect(tree.locator('.chosen .layer-name')).toHaveText('Deep text')
  await row('Card').getByTitle('Toggle children').click()
  await expect(row('Deep text')).toHaveCount(0)
  await row('Card').getByTitle('Toggle children').click()
  await expect(row('Deep text')).toHaveClass(/chosen/)

  await row('Section').hover()
  await row('Section').getByTitle('Hide', { exact: true }).click()
  for (const name of ['Section', 'Group', 'Card', 'Deep text', 'Side note']) await expect(row(name)).toHaveClass(/dim/)
  await expect(row('Board')).not.toHaveClass(/dim/)
  await expect(page.locator('.plane').getByText('Side note')).toHaveCount(0)
  await page.keyboard.press('Meta+z')
  await expect(tree.locator('.layer-row.dim')).toHaveCount(0)

  await row('Board').hover()
  await row('Board').getByTitle('Lock', { exact: true }).click()
  for (const name of ['Section', 'Card', 'Side note']) await expect(row(name).getByTitle(/^(Lock|Unlock|Hide|Show)$/)).toHaveCount(0)
  await row('Board').getByTitle('Unlock', { exact: true }).click()
  await expect(row('Card').getByTitle('Lock', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('status')).toHaveText('Saved')
})
