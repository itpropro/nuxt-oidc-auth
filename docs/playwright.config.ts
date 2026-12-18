import { existsSync } from 'node:fs'

import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4173'
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH

if (existsSync('/etc/NIXOS') && (executablePath === undefined || executablePath === '')) {
  throw new Error(
    'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH must point to a Nix-wrapped Chrome or Chromium binary on NixOS',
  )
}

export default defineConfig({
  testDir: './test',
  testMatch: '*.smoke.spec.ts',
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: 'line',
  outputDir: './test-results',
  webServer: {
    command: 'node test/serve-static.mjs',
    url: baseURL,
    reuseExistingServer: false,
  },
  use: {
    ...devices['Desktop Chrome'],
    baseURL,
    channel: executablePath === undefined || executablePath === '' ? 'chrome' : undefined,
    launchOptions: {
      executablePath,
    },
    trace: 'retain-on-failure',
  },
})
