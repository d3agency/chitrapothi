import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'checks',
  use: { channel: 'chrome', viewport: { width: 1440, height: 900 } },
  workers: 1,
  expect: { timeout: 4000 },
  timeout: 20000,
})
