import { test as base, expect, type Page, type Locator } from '@playwright/test'
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { unzipSync } from 'fflate'
import { createApp } from '../server/app'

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
  await page.getByRole('button', { name: sample ? 'Pricing card Open a sample design' : 'Blank file Start from scratch', exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByLabel('Canvas', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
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

test('inline editing reflows a flex card and keeps nested hits at three zoom levels', async ({ studio: page }) => {
  await open(page, true)
  const price = page.locator('.plane').getByText('$24')
  const button = page.locator('.plane').getByText('Get started', { exact: false })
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
  await page.getByLabel('Font', { exact: true }).selectOption('Lora')
  await expect(price).toHaveCSS('font-family', 'Lora')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.getByTitle('All files').click()
  await page.getByRole('link', { name: 'Pricing card' }).click()
  await expect(price).toHaveCSS('font-family', 'Lora')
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

test('export a sample to PNG and an offline ZIP with matching layout', async ({ studio: page }, info) => {
  await open(page, true)
  const frame = page.locator('.plane > div')
  const original = await rect(frame)
  for (const label of ['PNG 1×', 'PNG 2×', 'HTML + CSS']) {
    await page.getByRole('button', { name: 'Export', exact: true }).click()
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
