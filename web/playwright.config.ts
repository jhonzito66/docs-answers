import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  // Each test starts the server again on an empty database, so only one can run at a time.
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${process.env.E2E_PORT || 3201}`,
    contextOptions: { reducedMotion: 'reduce' }, // No colour or place is measured in the middle of a movement.
    channel: 'chromium', // The full browser in headless mode, as people use it.
    trace: 'retain-on-failure',
  },
})
