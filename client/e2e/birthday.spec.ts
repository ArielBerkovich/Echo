import { expect, test } from "@playwright/test";

test.use({ timezoneId: "UTC", reducedMotion: "reduce", viewport: { width: 420, height: 400 } });

test("plays a pending birthday in the foreground and recovers a lost claim response", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-29T23:59:45Z") });
  await page.addInitScript(() => {
    localStorage.setItem("echo.token", "birthday-test-token");
    let visible = false;
    Object.defineProperty(document, "visibilityState", { get: () => visible ? "visible" : "hidden" });
    document.hasFocus = () => visible;
    window.addEventListener("birthday-test-foreground", () => {
      visible = true;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
  });

  // The synthetic token is only valid inside the HTTP fixture.
  await page.routeWebSocket("**/socket.io/**", () => {});

  const user = { id: "birthday-fixture", username: "admin", displayName: "Admin", birthday: "11-30", birthYear: 2015, organizationStartDate: "2021-11-30", onboarded: true };
  const attempts: Array<{ date: string; claimId: string }> = [];
  let winningClaimId: string | undefined;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/users/me/birthday-celebration") {
      const claim = route.request().postDataJSON();
      attempts.push(claim);
      if (attempts.length === 1) {
        winningClaimId = claim.claimId;
        // The server committed the claim before the response was lost.
        return route.abort("connectionreset");
      }
      return route.fulfill({ json: { show: !!winningClaimId && claim.claimId === winningClaimId } });
    }
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users") return route.fulfill({ json: { users: [user] } });
    return route.fulfill({ json: {} });
  });

  const foreground = () => page.evaluate(() => window.dispatchEvent(new Event("birthday-test-foreground")));
  await page.goto("/");
  await expect(page.getByTestId("app-root")).toBeVisible();
  await page.clock.fastForward(20_000);
  expect(attempts).toHaveLength(0);

  const lostRequest = page.waitForEvent("requestfailed", request => request.url().endsWith("/birthday-celebration"));
  await foreground();
  await lostRequest;
  await page.clock.fastForward(31_000);
  const celebration = page.getByRole("dialog", { name: "Happy birthday, Admin!" });
  await expect(celebration).toBeVisible();
  await expect(celebration.locator(".birthday-wish")).toHaveText(
    "Here’s to a lovely day and a year full of things worth celebrating. Cake counts.",
  );
  expect(attempts).toEqual([
    { date: "2026-11-30", claimId: expect.stringMatching(/^[a-f0-9]{32}$/) },
    attempts[0],
  ]);

  const dismiss = celebration.getByRole("button", { name: "Back to workspace" });
  await expect(dismiss).toBeInViewport({ ratio: 1 });
  await dismiss.click();
  await foreground();
  await expect(celebration).toHaveCount(0);
  expect(attempts).toHaveLength(2);

  await page.reload();
  await expect(page.getByTestId("app-root")).toBeVisible();
  const response = page.waitForResponse(result => result.url().endsWith("/birthday-celebration"));
  await foreground();
  expect(await (await response).json()).toEqual({ show: false });
  expect(attempts[2].claimId).not.toBe(winningClaimId);
  await expect(celebration).toHaveCount(0);
});
