/*
 * From the repository root:
 *   npm install --no-save --package-lock=false playwright
 *   npx playwright install chromium firefox webkit
 *   npx playwright test --config tests/playwright.config.cjs
 */
const { defineConfig, devices } = require('playwright/test');
const { existsSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const staticRoot = existsSync(path.join(root, 'dist', 'index.html')) ? path.join(root, 'dist') : root;
const baseURL = 'http://127.0.0.1:4173';

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: 'mindflow.spec.cjs',
  use: { baseURL, reducedMotion: 'reduce', trace: 'retain-on-failure' },
  projects: [
    { name: 'laptop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1920, height: 1080 } } },
    { name: 'small-android', use: { ...devices['Pixel 7'], viewport: { width: 320, height: 640 } } },
    { name: 'iphone', use: { ...devices['iPhone 13'] } },
    { name: 'tablet-portrait', use: { ...devices['iPad (gen 7)'] } },
    { name: 'tablet-landscape', use: { ...devices['iPad (gen 7) landscape'] } },
  ],
  webServer: {
    command: (process.platform === 'win32' ? 'python' : 'python3') + ' -m http.server 4173 --bind 127.0.0.1',
    cwd: staticRoot,
    url: baseURL,
  },
});
