const { defineConfig } = require("@playwright/test");

// Use a disposable Echo workspace. ECHO_URL must point at the test client
// proxy, or any origin that serves both the frontend and REST API.
module.exports = defineConfig({
  testDir: "./e2e",
  testMatch: ["app-channels.spec.cjs", "fullscreen.spec.cjs"],
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: "list",
});
