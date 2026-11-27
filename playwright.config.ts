import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 90000,
  expect: { timeout: 15000 },
  use: {
    actionTimeout: 15000,
    baseURL: "http://127.0.0.1:5174",
    launchOptions: { executablePath: process.env.MANARA_TEST_CHROMIUM },
  },
  webServer: [
    {
      command:
        "node ../scripts/e2e-backend.mjs",
      cwd: "backend",
      url: "http://127.0.0.1:8001/up",
      timeout: 45000,
    },
    {
      command:
        "node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5174",
      env: { MANARA_BACKEND_ORIGIN: "http://127.0.0.1:8001" },
      url: "http://127.0.0.1:5174",
      timeout: 30000,
    },
  ],
});

