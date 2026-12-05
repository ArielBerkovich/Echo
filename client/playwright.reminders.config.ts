import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.js";

// Real-backend reminder lifecycle, fault injection, race, and layout coverage.
// Install both browsers with: npx playwright install chromium firefox
export default defineConfig({
  ...base,
  testMatch: ["reminders.spec.ts", "reminders-stress.spec.ts"],
  fullyParallel: false,
  workers: 1,
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
});
