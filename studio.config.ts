import { defineConfig } from '@playwright/test'

const executablePath = process.env.CHROME_PATH

export default defineConfig({
  testDir: 'checks',
  outputDir: 'test-results/studio',
  use: {
    ...(executablePath ? {} : { channel: 'chrome' }),
    launchOptions: { executablePath, args: ['--disable-lcd-text'] },
    viewport: { width: 1440, height: 900 },
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  expect: { timeout: 4000 },
  timeout: 20000,
})
