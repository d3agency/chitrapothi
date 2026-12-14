import { test, expect } from '@playwright/test'
import { cpus, release } from 'node:os'

test('@measure compare full rendering and offscreen deferral', async ({ page, browser }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', response => {
    if (!response.ok()) errors.push(`${response.status()} ${response.url()}`)
  })
  await page.goto('/')
  const cdp = await page.context().newCDPSession(page)
  console.log({ chrome: browser.version(), cpu: cpus()[0]?.model, os: release() })
  const trials = { all: new Array<number>(), visible: new Array<number>() }
  for (let trial = 0; trial <= 5; trial++) {
    for (const mode of ['all', 'visible'] as const) {
      await page.getByLabel('Sample document').selectOption(mode)
      await page.getByLabel('Plan name', { exact: true }).fill('Studio Pro for independent designers and creative teams')
      await page.getByRole('button', { name: '360' }).click()
      await page.waitForTimeout(250)
      const counts = await page.evaluate(() => ({
        layers: document.querySelectorAll('[data-layer]').length,
        rendered: [...document.querySelectorAll('article')].filter(el => el.checkVisibility({ contentVisibilityAuto: true })).length,
      }))
      expect(counts.layers).toBe(1000)
      expect(counts.rendered).toBeGreaterThan(0)
      if (mode === 'visible') expect(counts.rendered).toBeLessThan(20)
      else expect(counts.rendered).toBe(20)
      const grip = page.locator('.grip.right').first()
      const box = await grip.boundingBox()
      if (!box) throw new Error('Missing resize handle')
      const x = box.x + box.width / 2
      const y = box.y + 150
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 60, y, { steps: 10 })
      await page.mouse.move(x, y, { steps: 10 })
      if (!trial) await cdp.send('Performance.enable')
      const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
      const start = trial ? {} : await metrics()
      const trace = await grip.evaluateHandle(handle => {
        const input = document.querySelector('#width')
        if (!(input instanceof HTMLInputElement)) throw new Error('Missing width')
        const widths: number[] = []
        const times: number[] = []
        const track = () => {
          widths.push(input.valueAsNumber)
          times.push(performance.now())
        }
        handle.addEventListener('pointermove', track)
        handle.addEventListener('pointerup', () => handle.removeEventListener('pointermove', track), { once: true })
        return { widths, times }
      })
      await page.mouse.move(x + 180, y, { steps: 45 })
      await page.mouse.move(x, y, { steps: 45 })
      await page.mouse.up()
      const { widths, times } = await trace.jsonValue()
      await trace.dispose()
      const frames = times.slice(1).map((time, i) => time - (times[i] ?? NaN)).sort((a, b) => a - b)
      const p95 = Number(frames[Math.ceil(frames.length * .95) - 1]?.toFixed(2))
      expect(widths).toEqual(Array.from({ length: 90 }, (_, i) => 720 - 8 * Math.abs(44 - i)))
      await expect(page.locator('article').first()).toHaveCSS('width', '360px')
      await expect(page.locator('article').first()).toHaveAttribute('data-selected')
      if (!trial) {
        const end = await metrics()
        const delta = (name: string) => Number(((end[name] ?? 0) - (start[name] ?? 0)).toFixed(4))
        console.log('Profile', mode, counts, Object.fromEntries(['LayoutCount', 'LayoutDuration', 'ScriptDuration', 'RecalcStyleDuration', 'TaskDuration', 'Timestamp'].map(key => [key, delta(key)])))
        await cdp.send('Performance.disable')
      } else {
        trials[mode].push(p95)
        console.log({ trial, mode, moves: widths.length, p95, totalMs: Math.round(frames.reduce((a, b) => a + b)) })
      }
    }
  }
  console.log({ trials, errors })
  expect(errors).toEqual([])
})
