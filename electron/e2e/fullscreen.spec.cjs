const path = require("node:path");
const { _electron: electron, expect, test } = require("@playwright/test");

test("F11 toggles fullscreen once per press and ignores modifiers", async ({}, testInfo) => {
  const app = await electron.launch({
    args: [path.resolve(__dirname, ".."), "--user-data-dir=" + testInfo.outputPath("desktop-data")],
    env: { ...process.env, ELECTRON_START_URL: "about:blank", ECHO_DISABLE_AUTO_UPDATE: "1" },
  });
  try {
    await app.firstWindow();
    // Renderer keyboard events bypass Electron's before-input-event handler.
    const sendF11 = (type, modifiers = []) => app.evaluate(({ BrowserWindow }, input) => {
      const window = BrowserWindow.getAllWindows()[0];
      window.focus();
      window.webContents.sendInputEvent(input);
    }, { type, keyCode: "F11", modifiers });
    const fullscreen = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
    await sendF11("keyDown", ["shift"]);
    await sendF11("keyUp", ["shift"]);
    expect(await fullscreen()).toBe(false);
    await sendF11("keyDown");
    await expect.poll(fullscreen).toBe(true);
    await sendF11("keyDown", ["isAutoRepeat"]);
    await sendF11("keyUp");
    expect(await fullscreen()).toBe(true);
    await sendF11("keyDown");
    await sendF11("keyUp");
    await expect.poll(fullscreen).toBe(false);
  } finally {
    await app.close();
  }
});
