import { test as base, expect, type Browser, type Page, type Locator } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { createApp } from '../server/app'

type Guest = { page: Page; close: () => Promise<void> }
const test = base.extend<{ owner: Page; visit: (url: string) => Promise<Page> }>({
  owner: async ({ page }, use) => {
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
  visit: async ({ browser }, use) => {
    const guests: Guest[] = []
    const errors: string[] = []
    await use(async url => {
      const guest = await open(browser, url)
      guest.page.on('pageerror', e => errors.push(e.message))
      guests.push(guest)
      return guest.page
    })
    for (const guest of guests) await guest.close()
    expect(errors).toEqual([])
  },
})

async function open(browser: Browser, url: string): Promise<Guest> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await context.newPage()
  await page.goto(url)
  return { page, close: () => context.close() }
}

async function sample(page: Page) {
  await page.getByRole('button', { name: 'Pricing card 420 × 564', exact: true }).click()
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByLabel('Canvas', { exact: true })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

async function createLink(page: Page, label = 'Acme, Priya') {
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Share' })
  await dialog.getByLabel('Link label').fill(label)
  await dialog.getByRole('button', { name: 'Create link' }).click()
  const url = await dialog.getByLabel(label).locator('code').textContent()
  if (!url) throw Error('No link')
  expect(url).toMatch(/\/share\/[\w-]{43}$/)
  return { url, dialog }
}

async function rect(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw Error('Expected visible element')
  return box
}

test('a guest opens a link without signing in and sees the design read-only', async ({ owner, visit }) => {
  await sample(owner)
  const { url, dialog } = await createLink(owner)
  await expect(dialog.getByText('Not opened yet')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  const guest = await visit(url)
  await expect(guest.locator('.plane').getByText('Studio Pro', { exact: true })).toBeVisible()
  await expect(guest.locator('.studio-file strong')).toHaveText('Pricing card')
  await expect(guest.getByPlaceholder('Password')).toHaveCount(0)
  await expect(guest.locator('.tree, .inspector')).toHaveCount(0)
  await expect(guest.getByRole('button', { name: 'Export' })).toHaveCount(0)
  expect((await guest.request.get(new URL('/api/files', url).href)).status()).toBe(401)
  expect((await guest.request.get(new URL('/api/session', url).href)).status()).toBe(200)
  const title = guest.locator('.plane').getByText('Studio Pro', { exact: true })
  const before = await rect(title)
  await guest.mouse.move(before.x + 5, before.y + 5)
  await guest.mouse.down()
  await guest.mouse.move(before.x + 105, before.y + 45, { steps: 4 })
  await guest.mouse.up()
  const after = await rect(title)
  expect([after.x - before.x, after.y - before.y]).toEqual([100, 40])
  await owner.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(owner.getByRole('dialog', { name: 'Share' }).getByText(/Last opened/)).toBeVisible()
  await owner.getByRole('dialog', { name: 'Share' }).getByRole('button', { name: 'Close' }).click()

  await owner.locator('.plane').getByText('Studio Pro', { exact: true }).dblclick()
  await owner.keyboard.insertText('Studio Max')
  await owner.keyboard.press('Meta+Enter')
  await expect(owner.getByRole('status')).toHaveText('Saved')
  await expect(guest.locator('.plane').getByText('Studio Max', { exact: true })).toBeVisible({ timeout: 6000 })
})

test('a shared file shows its uploaded image to the guest and keeps hidden layers off the page', async ({ owner, visit }) => {
  await sample(owner)
  const image = owner.locator('.plane img')
  await image.click()
  const chooser = owner.waitForEvent('filechooser')
  await owner.getByText('Replace image').click()
  const buffer = await sharp({ create: { width: 112, height: 184, channels: 3, background: '#5a71fa' } }).png().toBuffer()
  await (await chooser).setFiles({ name: 'test.png', mimeType: 'image/png', buffer })
  await expect(image).toHaveJSProperty('naturalWidth', 112)
  await owner.locator('.plane').getByText('Start free trial', { exact: true }).click()
  await owner.locator('.chosen').hover()
  await owner.locator('.chosen').getByTitle('Hide', { exact: true }).click()
  await expect(owner.getByRole('status')).toHaveText('Saved')
  const { url } = await createLink(owner)
  const guest = await visit(url)
  const shown = guest.locator('.plane img')
  await expect(shown).toHaveJSProperty('naturalWidth', 112)
  expect(await shown.getAttribute('src')).toMatch(/^\/api\/share\/[\w-]{43}\/assets\/[a-f0-9]{64}$/)
  await expect(guest.locator('.plane').getByText('Studio Pro', { exact: true })).toBeVisible()
  await expect(guest.locator('.plane').getByText('Start free trial')).toHaveCount(0)
})
