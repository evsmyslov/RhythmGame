import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  timeout: 45000,
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 960, height: 540 },
    locale: "en-US",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    screenshot: "only-on-failure",
    trace: "retain-on-failure"
  },
  webServer: {
    command: `python3 "${resolve("tests/fixtures/serve-client.py")}"`,
    cwd: resolve(process.env.PULSEWAKE_DIST || "dist"),
    url: "http://127.0.0.1:4173/index.html",
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "ignore"
  }
});
