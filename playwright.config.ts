// Playwright tests: drive the built page (dist/) through window.agent, as an agent would.
//   npm run build && npm test
import { defineConfig } from "@playwright/test";

const port = Number(process.env.DUPLEXLAB_TEST_PORT ?? 8766);

export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}/`,
    viewport: { width: 1400, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `node scripts/serve.mjs --port ${port}`,
    url: `http://localhost:${port}/index.html`,
    reuseExistingServer: !process.env.CI,
  },
});
