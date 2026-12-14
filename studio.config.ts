import { defineConfig } from '@playwright/test'

const browser = process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : { channel: 'chrome' }

export default defineConfig({
  testDir: 'checks',
  outputDir: 'test-results/studio',
  use: { ...browser, viewport: { width: 1440, height: 900 }, trace: process.env.CI ? 'retain-on-failure' : 'off' },
  workers: 1,
  expect: { timeout: 4000 },
  timeout: 20000,
})
