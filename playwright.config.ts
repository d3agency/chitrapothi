import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'
const browser = process.env.CHROME_PATH ? { launchOptions: { executablePath: process.env.CHROME_PATH } } : { channel: 'chrome' }

export default defineConfig({
  testDir: './tests',
  outputDir: 'test-results/lab',
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  use: {
    baseURL,
    ...browser,
    viewport: { width: 1440, height: 900 },
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  webServer: {
    command: 'npm run lab',
    url: baseURL,
  },
})
