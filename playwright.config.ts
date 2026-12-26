import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" },
    },
  ],
  // One copy without a backend, and one using this checkout's own test database (LUMA_PORT=3310 pnpm luma:setup).
  webServer: [
    { command: "pnpm start --hostname 127.0.0.1 --port 3100", url: "http://127.0.0.1:3100", env: { LUMA_SITE_URL: "" }, reuseExistingServer: false },
    { command: "pnpm start --hostname 127.0.0.1 --port 3101", url: "http://127.0.0.1:3101/sign-in", env: { LUMA_SITE_URL: "http://127.0.0.1:3311" }, reuseExistingServer: false },
  ],
});
