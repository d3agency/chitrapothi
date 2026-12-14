import { test, expect, type Locator } from '@playwright/test'
import { pathToFileURL } from 'node:url'

const title = 'Studio Pro for independent designers and creative teams'

async function layout(card: Locator, zoom = 1) {
  return card.evaluate((root, scale) => {
    const base = root.getBoundingClientRect()
    const round = (n: number) => Math.round(n / scale * 100) / 100
    return [root, ...root.querySelectorAll('*')].map(node => {
      const rect = node.getBoundingClientRect()
      const lines: string[] = []
      const text = node.firstChild
      if (text instanceof Text && !node.children.length) {
        const range = document.createRange()
        let top = -Infinity
        for (let i = 0; i < text.length; i++) {
          range.setStart(text, i)
          range.setEnd(text, i + 1)
          const y = range.getBoundingClientRect().top
          if (y !== top) lines.push('')
          lines[lines.length - 1] += text.data.charAt(i)
          top = y
        }
      }
      return {
        tag: node.tagName, lines, x: round(rect.x - base.x), y: round(rect.y - base.y),
        w: round(rect.width), h: round(rect.height),
      }
    })
  }, zoom)
}

for (const mode of ['single', 'all', 'visible']) {
  test(`${mode}: edit, select and compare the downloaded page`, async ({ page, browser }, info) => {
    const failures: string[] = []
    page.on('pageerror', e => failures.push(e.message))
    await page.goto('/')
    await page.getByLabel('Sample document').selectOption(mode)
    const cards = page.getByRole('article')
    const first = cards.first()
    await expect(cards).toHaveCount(mode === 'single' ? 1 : 20)
    if (mode !== 'single') await expect(cards.locator('xpath=descendant-or-self::*[@data-layer]')).toHaveCount(1000)
    const output = await browser.newPage({ offline: true })
    output.on('pageerror', e => failures.push(e.message))
    output.on('request', req => {
      if (/^https?:/.test(req.url())) failures.push(req.url())
    })
    for (const scale of [.5, 1, 2]) {
      await page.getByLabel('Zoom', { exact: true }).selectOption(`${scale * 100}%`)
      const heading = first.getByRole('heading')
      await heading.dblclick()
      await page.keyboard.insertText(title)
      await page.keyboard.press('Enter')
      await expect(heading).toHaveText(title)
      await expect(page.getByLabel('Plan name', { exact: true })).toHaveValue(title)
      const lineCounts: number[] = []
      for (const width of [360, 720]) {
        await page.getByRole('button', { name: String(width), exact: true }).click()
        await first.getByText('Priority support').click()
        await expect(page.getByRole('button', { name: 'Benefit', pressed: true })).toBeVisible()
        await expect(first.getByText('Priority support')).toHaveAttribute('data-selected')
        const canvas = await layout(first, scale)
        expect(canvas[0]?.w).toEqual(width)
        lineCounts.push(canvas.find(box => box.tag === 'H1')?.lines.length ?? 0)
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Export HTML' }).click()
        const file = info.outputPath(`${width}-${scale}.html`)
        await (await download).saveAs(file)
        await output.goto(pathToFileURL(file).href)
        const exported = output.getByRole('article')
        expect(await layout(exported)).toEqual(canvas)
        await expect(output.locator('script, [data-layer], [contenteditable], [data-selected]')).toHaveCount(0)
        expect(await output.locator('img').evaluate(img => img instanceof HTMLImageElement ? img.naturalWidth : 0)).toBeGreaterThan(0)
        await page.getByRole('button', { name: 'Preview' }).click()
        const preview = page.frameLocator('iframe').getByRole('article')
        expect(await layout(preview)).toEqual(canvas)
        expect((await page.locator('iframe').boundingBox())?.width).toEqual(width)
        await page.getByRole('button', { name: 'Canvas' }).click()
        await expect(first.getByText('Priority support')).toHaveAttribute('data-selected')
      }
      expect(lineCounts[0]).toBeGreaterThan(lineCounts[1] ?? 0)
      await page.getByLabel('Plan name', { exact: true }).fill('Studio Pro')
    }
    await output.close()
    expect(failures).toEqual([])
  })
}

test('wrapping moves the price and button equally, and edits remain plain text', async ({ page }) => {
  await page.goto('/')
  const card = page.getByRole('article')
  const before = await layout(card)
  const text = `${title} <img src=x> & more`
  await page.getByLabel('Plan name', { exact: true }).fill(text)
  const after = await layout(card)
  const distance = (label: string) => {
    const find = (boxes: typeof before) => boxes.find(box => box.lines.includes(label))?.y ?? NaN
    return find(after) - find(before)
  }
  expect(distance('$24')).toBeGreaterThan(0)
  expect(distance('Get started')).toBeCloseTo(distance('$24'), 1)
  await page.getByRole('button', { name: 'Preview' }).click()
  const preview = page.frameLocator('iframe')
  await expect(preview.getByRole('heading')).toHaveText(text)
  await expect(preview.locator('img')).toHaveCount(1)
  await page.getByRole('button', { name: 'Canvas' }).click()
  await page.getByRole('button', { name: 'Reset sample' }).click()
  await page.getByRole('dialog').getByText('Reset sample').click()
  await expect(card.getByRole('heading')).toHaveText('Studio Pro')
})

test('dragging either edge resizes the frame at each scale', async ({ page }) => {
  await page.goto('/')
  for (const scale of [.5, 1, 2]) {
    await page.getByLabel('Zoom', { exact: true }).selectOption(`${scale * 100}%`)
    for (const side of ['left', 'right']) {
      const grip = page.locator(`.grip.${side}`)
      await grip.scrollIntoViewIfNeeded()
      const box = await grip.boundingBox()
      if (!box) throw new Error('No handle')
      const x = box.x + box.width / 2
      const y = box.y + 32
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 30 * scale, y, { steps: 4 })
      await page.mouse.up()
      await expect(page.getByLabel('Frame width')).toHaveValue(side === 'left' ? '360' : '420')
    }
  }
})

test('scrolling through deferred frames keeps the edits on the right card', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Sample document').selectOption('visible')
  const cards = page.getByRole('article')
  await cards.last().getByRole('heading').click()
  await page.getByLabel('Plan name', { exact: true }).fill('Last plan')
  await cards.first().getByText('Studio Pro').click()
  await expect(page.getByLabel('Plan name', { exact: true })).toHaveValue('Studio Pro')
  await cards.last().getByText('Last plan').click()
  await expect(page.getByLabel('Plan name', { exact: true })).toHaveValue('Last plan')
})
