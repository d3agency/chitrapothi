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

const live = { timeout: 7000 }

async function comment(page: Page, target: Locator, text: string, at = { fx: .5, fy: .5 }, name?: string) {
  const box = await rect(target)
  await page.mouse.click(box.x + box.width * at.fx, box.y + box.height * at.fy)
  const card = page.getByRole('dialog', { name: 'New comment' })
  if (name) {
    await card.getByLabel('Your name').fill(name)
    await card.getByLabel('Email (optional)').fill(`${name.toLowerCase()}@acme.example`)
  }
  await card.getByLabel('Comment', { exact: true }).fill(text)
  await card.getByRole('button', { name: 'Post' }).click()
  await expect(page.getByRole('dialog', { name: /^Thread by / })).toContainText(text)
}

async function placedOn(page: Page, layer: Locator, at: { fx: number; fy: number }) {
  const box = await rect(layer)
  const pin = await rect(page.locator('.pin').first())
  expect(Math.abs(pin.x - (box.x + box.width * at.fx))).toBeLessThan(1.5)
  expect(Math.abs(pin.y + pin.height - (box.y + box.height * at.fy))).toBeLessThan(1.5)
}

test('a guest comments, the owner replies, the guest resolves and both sides follow', async ({ owner, visit }) => {
  await sample(owner)
  const { url, dialog } = await createLink(owner)
  await dialog.getByRole('button', { name: 'Close' }).click()
  const guest = await visit(url)
  await expect(guest.getByRole('button', { name: 'Comment', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await comment(guest, guest.locator('.plane').getByText('Studio Pro', { exact: true }), 'Make the title bigger', { fx: .3, fy: .5 }, 'Priya')
  await expect(guest.locator('.pin')).toHaveCount(1)
  await expect(guest.locator('.review-name')).toHaveText('Priya')

  await expect(owner.locator('.tool-count')).toHaveText('1', live)
  await owner.keyboard.press('c')
  await expect(owner.getByRole('complementary', { name: 'Comments' })).toContainText('Make the title bigger')
  await owner.locator('.pin').click()
  const thread = owner.getByRole('dialog', { name: 'Thread by Priya' })
  await expect(thread).toContainText('priya@acme.example')
  await expect(thread).toContainText('Through the link “Acme, Priya”')
  await thread.getByLabel('Your name').fill('Dhruv')
  await thread.getByLabel('Reply').fill('On it')
  await thread.getByRole('button', { name: 'Post' }).click()
  await expect(thread.locator('.comment')).toHaveCount(2)
  await expect(thread.locator('.comment').last()).toContainText('Owner')

  const guestThread = guest.getByRole('dialog', { name: 'Thread by Priya' })
  await expect(guestThread.locator('.comment').last()).toContainText('On it', live)
  await expect(guestThread.locator('.comment').last()).toContainText('Owner')
  await expect(guestThread).not.toContainText('acme.example')
  await guestThread.getByRole('button', { name: 'Resolve' }).click()
  await expect(guestThread.locator('.thread-head')).toContainText('Resolved')
  await expect(thread.locator('.thread-head')).toContainText('Resolved', live)
  await expect(owner.locator('.tool-count')).toHaveCount(0)
  await thread.getByRole('button', { name: 'Reopen' }).click()
  await expect(guestThread.locator('.thread-head')).toContainText('Comment', live)

  await owner.getByTitle('All files').click()
  await expect(owner.getByLabel('1 open comment')).toBeVisible()
})

test('pins follow their layer through reflow and zoom, detach when it is deleted and come back on undo', async ({ owner, visit }) => {
  await sample(owner)
  const { url, dialog } = await createLink(owner)
  await dialog.getByRole('button', { name: 'Close' }).click()
  const guest = await visit(url)
  const at = { fx: .4, fy: .5 }
  const price = (page: Page) => page.locator('.plane').getByText('$24', { exact: true })
  await comment(guest, price(guest), 'Can this be $19?', at, 'Priya')
  await guest.keyboard.press('Escape')
  await placedOn(guest, price(guest), at)
  await owner.keyboard.press('c')
  await expect(owner.locator('.pin')).toHaveCount(1, live)
  await placedOn(owner, price(owner), at)
  const before = (await rect(owner.locator('.pin'))).y

  await owner.keyboard.press('v')
  await owner.locator('.plane').getByText('Studio Pro', { exact: true }).dblclick()
  await owner.keyboard.insertText('Studio Pro for independent designers and creative teams')
  await owner.keyboard.press('Meta+Enter')
  await expect(owner.getByRole('status')).toHaveText('Saved')
  await owner.keyboard.press('c')
  await expect.poll(async () => (await rect(owner.locator('.pin'))).y).toBeGreaterThan(before + 20)
  await placedOn(owner, price(owner), at)
  await expect(guest.locator('.plane').getByText(/independent designers/)).toBeVisible(live)
  await placedOn(guest, price(guest), at)
  for (const control of ['Zoom out', 'Actual size', 'Zoom in', 'Zoom in']) {
    await owner.getByTitle(control, { exact: true }).click()
    await placedOn(owner, price(owner), at)
    await guest.getByTitle(control, { exact: true }).click()
    await placedOn(guest, price(guest), at)
  }

  await owner.keyboard.press('v')
  await price(owner).click()
  await owner.keyboard.press('Delete')
  await expect(price(owner)).toHaveCount(0)
  await owner.keyboard.press('c')
  await expect(owner.locator('.pin')).toHaveClass(/detached/)
  await expect(owner.locator('.pin')).toHaveAttribute('title', 'The layer this comment was on was removed.')
  await expect(guest.locator('.pin')).toHaveClass(/detached/, live)
  await owner.keyboard.press('v')
  await owner.keyboard.press('Meta+z')
  await expect(price(owner)).toHaveCount(1)
  await owner.keyboard.press('c')
  await expect(owner.locator('.pin')).not.toHaveClass(/detached/)
  await placedOn(owner, price(owner), at)
  await expect(guest.locator('.pin')).not.toHaveClass(/detached/, live)

  await owner.keyboard.press('v')
  await price(owner).click()
  const row = owner.locator('.tree .layer-row.chosen')
  await row.hover()
  await row.getByTitle('Hide', { exact: true }).click()
  await expect(price(owner)).toHaveCount(0)
  await owner.keyboard.press('c')
  await expect(owner.locator('.pin')).toHaveCount(1)
  await expect(owner.locator('.pin')).not.toHaveClass(/detached/)
})

test('turning comments off hides them from the guest, and revoking ends the link', async ({ owner, visit }) => {
  owner.on('dialog', prompt => void prompt.accept())
  await sample(owner)
  const { url, dialog } = await createLink(owner)
  const guest = await visit(url)
  await comment(guest, guest.locator('.plane').getByText('Studio Pro', { exact: true }), 'Looks good', undefined, 'Priya')
  const link = dialog.getByLabel('Acme, Priya')
  await link.getByLabel('Allow comments').uncheck()
  await expect(link.getByLabel('Allow comments')).not.toBeChecked()
  await expect(guest.locator('.pin')).toHaveCount(0, live)
  await expect(guest.getByRole('button', { name: 'Comment', exact: true })).toHaveCount(0)
  await expect(guest.getByRole('complementary', { name: 'Comments' })).toHaveCount(0)
  await expect(guest.locator('.plane').getByText('Studio Pro', { exact: true })).toBeVisible()
  await owner.keyboard.press('Escape')
  await owner.keyboard.press('c')
  await expect(owner.locator('.pin')).toHaveCount(1)
  await owner.getByRole('button', { name: 'Share', exact: true }).click()
  await owner.getByRole('dialog', { name: 'Share' }).getByLabel('Acme, Priya').getByRole('button', { name: 'Revoke' }).click()
  await expect(owner.getByRole('dialog', { name: 'Share' })).toContainText('No links yet.')
  await expect(guest.getByText('This link is no longer available.')).toBeVisible(live)
  const reopened = await visit(url)
  await expect(reopened.getByText('This link is no longer available.')).toBeVisible()
  await expect(reopened.getByText('Ask the person who sent it for a new one.')).toBeVisible()
})
