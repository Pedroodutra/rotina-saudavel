import { defineConfig, devices } from '@playwright/test';

// e2e da jornada offline (H1). Serve o build de produção com `vite preview`
// (o service worker só existe no build). Rode `npm run build` antes.
// PLAYWRIGHT_CHROMIUM_PATH (opcional) aponta para um Chromium já instalado,
// para ambientes onde `npx playwright install chromium` não consegue baixar.
const PORT = 4173;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Pixel 7'], ...(executablePath ? { launchOptions: { executablePath } } : {}) },
    },
  ],
  webServer: {
    command: `npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
