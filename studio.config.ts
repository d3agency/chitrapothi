import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'checks',
  use: { channel: 'chrome', launchOptions: { args: ['--disable-lcd-text'] }, viewport: { width: 1440, height: 900 } },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  expect: { timeout: 4000 },
  timeout: 20000,
})
