const path = require("node:path");
const { _electron: electron, expect, test } = require("@playwright/test");

const electronDir = path.resolve(__dirname, "..");
const executablePath = process.env.ECHO_ELECTRON_EXECUTABLE;
const echoUrl = process.env.ECHO_URL || "http://localhost:8091";
const rhssoPort = new URL(process.env.RHSSO_ORIGIN || "http://localhost:8180").port;
const rhssoUser = process.env.RHSSO_USER || "jane.doe";
const rhssoPassword = process.env.RHSSO_PASSWORD || "UserPassword1";

test("signs in through RHSSO, sends messages, and signs out from the Electron shell", async ({}, testInfo) => {
  const userDataDir = testInfo.outputPath("electron-user-data");
  const app = await electron.launch({
    ...(executablePath ? { executablePath: path.resolve(executablePath) } : {}),
    args: [...(executablePath ? [] : [electronDir]), `--user-data-dir=${userDataDir}`],
    cwd: electronDir,
    env: {
      ...process.env,
      ELECTRON_START_URL: "",
      ECHO_BACKEND_URL: echoUrl,
      ECHO_DISABLE_AUTO_UPDATE: "1",
    },
  });

  try {
    if (executablePath) {
      expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true);
    }
    const mainWindow = await app.firstWindow();
    await mainWindow.waitForURL((url) => url.protocol === "file:");
    await expect(mainWindow.getByRole("button", { name: "Sign in with RHSSO" })).toBeVisible();
    expect(await mainWindow.evaluate(() => Boolean(window.echoDesktopAuth))).toBe(true);

    const rhssoWindowPromise = app.waitForEvent("window");
    await mainWindow.getByRole("button", { name: "Sign in with RHSSO" }).click();
    const rhssoWindow = await rhssoWindowPromise;

    await rhssoWindow.waitForURL((url) => url.port === rhssoPort);
    await expect(rhssoWindow.locator("#username")).toBeVisible();
    await rhssoWindow.locator("#username").fill(rhssoUser);
    await rhssoWindow.locator("#password").fill(rhssoPassword);
    await rhssoWindow.locator("#kc-login").click();

    const creationModal = mainWindow.getByTestId("creation-migration-modal");
    await expect(creationModal.or(mainWindow.getByTestId("rail-settings"))).toBeVisible();
    if (await creationModal.isVisible().catch(() => false)) {
      await creationModal.getByLabel("Date of birth").fill("1994-06-12");
      await creationModal.getByLabel("Date you joined the organization").fill("2021-09-06");
      await creationModal.getByRole("button", { name: "Create a new Echo account" }).click();
    }

    await expect(mainWindow.getByTestId("rail-settings")).toBeVisible();
    // The walkthrough is scheduled shortly after the authenticated workspace
    // mounts, so it may not exist at the first render. Let that timer settle
    // before continuing, otherwise it can appear over the sign-out dialog.
    const skipTour = mainWindow.getByRole("button", { name: "Skip tour" });
    await skipTour.waitFor({ state: "visible", timeout: 2_000 }).catch(() => {});
    if (await skipTour.isVisible().catch(() => false)) await skipTour.click();
    await expect(mainWindow.locator(".wt-overlay")).toHaveCount(0);

    await expect(mainWindow.getByTestId("profile-completion-modal")).toHaveCount(0);
    const composer = mainWindow.getByTestId("composer-editor");
    await expect(composer).toBeVisible();
    const messages = [1, 2, 3].map(
      (index) => `Electron RHSSO smoke message ${index} ${Date.now()}`
    );
    for (const message of messages) {
      await composer.fill(message);
      await composer.press("Enter");
      await expect(mainWindow.locator(".messages .message").getByText(message, { exact: true })).toBeVisible();
      await expect(composer).toHaveText("");
    }

    await mainWindow.getByTestId("rail-settings").click();
    await mainWindow.getByTestId("settings-logout").click();
    await mainWindow.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(mainWindow.getByRole("button", { name: "Sign in with RHSSO" })).toBeVisible();
  } finally {
    await app.close();
  }
});
