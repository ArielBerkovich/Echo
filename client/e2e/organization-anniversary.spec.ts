import { expect, test } from "@playwright/test";

test.use({ timezoneId: "UTC", reducedMotion: "reduce" });

for (const [workspaceName, anniversaryName, milestone] of [
  ["mashov", "mashoversery", "5 years with mashov."],
  ["Studio", "Studioversery", "5 years with Studio."],
  ["Echo", "anniversery", "5 years with the organization."],
]) {
  test(`celebrates ${anniversaryName} once and queues a birthday on the same day`, async ({ page }) => {
    await page.clock.install({ time: new Date("2026-11-29T23:59:45Z") });
    await page.addInitScript(() => {
      localStorage.setItem("echo.token", "anniversary-test-token");
      let visible = false;
      Object.defineProperty(document, "visibilityState", { get: () => visible ? "visible" : "hidden" });
      document.hasFocus = () => visible;
      window.addEventListener("anniversary-test-foreground", () => {
        visible = true;
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
      });
    });
    await page.routeWebSocket("**/socket.io/**", () => {});

    const user = { id: "anniversary-fixture", username: "alice", displayName: "Alice", birthday: "11-30", birthYear: 2000, organizationStartDate: "2021-11-30", onboarded: true };
    const workspaceLogoUrl = "/api/files/logo.png";
    const requests: string[] = [];

    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/organization-anniversary") || path.endsWith("/birthday-celebration")) {
        const show = !requests.includes(path);
        expect(route.request().postDataJSON()).toEqual({
          date: "2026-11-30", claimId: expect.stringMatching(/^[a-f0-9]{32}$/),
        });
        requests.push(path);
        return route.fulfill({ json: { show } });
      }
      if (path === "/api/auth/me") return route.fulfill({ json: { user } });
      if (path === "/api/users") return route.fulfill({ json: { users: [user] } });
      if (path === "/api/workspace") return route.fulfill({ json: { workspace: { name: workspaceName, logoUrl: workspaceLogoUrl } } });
      return route.fulfill({ json: {} });
    });

    const foreground = () => page.evaluate(() => window.dispatchEvent(new Event("anniversary-test-foreground")));
    await page.goto("/");
    await expect(page.getByTestId("app-root")).toBeVisible();
    await page.clock.fastForward(20_000);
    expect(requests).toHaveLength(0);

    const greetings = [];
    const dialog = page.getByRole("dialog");
    await foreground();
    for (let i = 0; i < 2; i++) {
      await expect(dialog).toBeVisible();
      const greeting = await dialog.locator(".birthday-greeting").textContent();
      if (greeting?.includes("versery") || greeting?.includes("anniversery")) {
        await expect(dialog.locator(".anniversary-mark img")).toBeVisible();
      }
      greetings.push(greeting);
      if (greeting === `Happy ${anniversaryName}, Alice!`) {
        await expect(dialog).toContainText(milestone);
      }
      await dialog.getByRole("button", { name: "Back to workspace" }).click();
    }

    expect(greetings.sort()).toEqual(["Happy birthday, Alice!", `Happy ${anniversaryName}, Alice!`].sort());
    await expect(dialog).toHaveCount(0);
    expect(requests).toHaveLength(2);

    await page.reload();
    await expect(page.getByTestId("app-root")).toBeVisible();
    await foreground();
    await expect.poll(() => requests.length).toBe(4);
    await expect(dialog).toHaveCount(0);
  });
}

test("a member can set their organization start date but cannot remove it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
  await page.addInitScript(() => localStorage.setItem("echo.token", "anniversary-test-token"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user = { id: "anniversary-member", username: "alice", displayName: "Alice", onboarded: true, birthday: "05-24", birthYear: 2000, organizationStartDate: "2020-05-24" as string | null };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users") return route.fulfill({ json: { users: [user] } });
    if (path === "/api/users/me") {
      if (route.request().method() === "PATCH") {
        user.organizationStartDate = route.request().postDataJSON().organizationStartDate;
      }
      return route.fulfill({ json: { user } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto("/settings/account");
  const field = page.getByLabel("Date you joined the organization");
  const form = page.locator(".organization-anniversary-form");
  const save = form.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await field.fill("2021-09-16");
  await save.click();
  await expect(form.getByRole("status")).toContainText("Saved");
  expect(user.organizationStartDate).toBe("2021-09-16");
  await page.reload();
  await expect(field).toHaveValue("2021-09-16");
  await expect(form.getByRole("button", { name: "Remove" })).toHaveCount(0);
});

test("a member can independently opt out of public celebrations and retry a failed save", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.token", "celebration-preferences-test"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user = {
    id: "celebration-member", username: "alice", displayName: "Alice", onboarded: true,
    birthday: "05-24", birthYear: 2000, organizationStartDate: "2020-05-24",
    announceBirthday: true, announceWorkAnniversary: true,
  };
  let attempts = 0;
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/users") return route.fulfill({ json: { users: [user] } });
    if (pathname === "/api/users/me" && route.request().method() === "PATCH") {
      const preferences = route.request().postDataJSON();
      expect(preferences).toEqual({ announceBirthday: false, announceWorkAnniversary: true });
      if (++attempts === 1) return route.fulfill({ status: 500, json: { error: "Could not save" } });
      Object.assign(user, preferences);
      return route.fulfill({ json: { user } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto("/settings/account");
  const birthday = page.getByRole("checkbox", { name: "Announce my birthday" });
  const anniversary = page.getByRole("checkbox", { name: "Announce my work anniversary" });
  const form = page.locator(".celebration-post-form");
  const save = form.getByRole("button", { name: "Save" });
  await expect(birthday).toBeChecked();
  await expect(anniversary).toBeChecked();
  await expect(save).toBeDisabled();
  await birthday.uncheck();
  await save.click();
  await expect(form.getByRole("alert")).toContainText("Please try again");
  await expect(birthday).not.toBeChecked();
  await save.click();
  await expect(form.getByRole("status")).toContainText("Saved");
  await page.reload();
  await expect(birthday).not.toBeChecked();
  await expect(anniversary).toBeChecked();
});

test("admin account settings have no profile date or celebration controls", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.token", "admin-celebration-test"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user = { id: "admin-celebration", username: "admin", displayName: "Admin", isAdmin: true, onboarded: true };
  await page.route("**/api/**", route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/auth/me") return route.fulfill({ json: { user } });
    if (pathname === "/api/users") return route.fulfill({ json: { users: [user] } });
    return route.fulfill({ json: {} });
  });
  await page.goto("/settings/account");
  await expect(page.getByTestId("settings-display-name")).toBeVisible();
  await expect(page.locator(".settings-birthday-field")).toHaveCount(0);
  await expect(page.getByLabel("Date you joined the organization")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Announce my birthday" })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Announce my work anniversary" })).toHaveCount(0);
});
