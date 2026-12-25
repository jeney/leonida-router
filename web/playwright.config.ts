import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'e2e', timeout: 90_000, workers: 4, fullyParallel: true, reporter: 'list',
  use: { baseURL: process.env.PAGE ?? 'http://localhost:4173/leonida-router/', launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
  projects: [{ name: 'phone', use: { ...devices['iPhone 14'], browserName: 'chromium' } }, { name: 'desktop', use: { viewport: { width: 1280, height: 800 } }, grep: /@wide/ }],
  webServer: process.env.PAGE ? undefined : { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173/leonida-router/', reuseExistingServer: true },
});
