import { expect, test } from "@playwright/test";

test("changes medal givers from the Echo Honors settings page", async ({ page }) => {
  const admin = { id: "admin", username: "admin", displayName: "Admin", isAdmin: true, onboarded: true };
  const alice = { id: "alice", username: "alice", displayName: "Alice Example" };
  const bob = { id: "bob", username: "bobby", displayName: "Bob Example" };
  const carol = { id: "carol", username: "carol", displayName: "Carol Example" };

  await page.addInitScript(() => localStorage.setItem("echo.token", "honors-settings-admin"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user: admin } });
    if (path === "/api/users") return route.fulfill({ json: { users: [admin, alice, bob, carol], hasMore: false } });
    if (path === "/api/workspace") return route.fulfill({ json: { workspace: { name: "Echo" } } });
    if (path === "/api/honors/admin/config") {
      const givers = route.request().method() === "PUT" ? [bob, carol] : [alice];
      return route.fulfill({ json: { medalGivers: givers.map((giver) => ({ ...giver, _id: giver.id })) } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto("/settings/honors");
  const settings = page.getByTestId("honors-settings");
  const picker = settings.getByRole("combobox", { name: "Medal givers" });
  const removeAlice = settings.getByRole("button", { name: /Remove Alice/i });
  await expect(removeAlice).toBeVisible();

  await picker.fill("@bobby");
  await picker.press("Enter");
  await expect(settings.getByRole("button", { name: /Remove Bob/i })).toBeVisible();
  await settings.getByRole("option", { name: /Carol/ }).click();
  await expect(settings.getByRole("button", { name: /Remove Carol/i })).toBeVisible();
  await picker.press("Escape");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await removeAlice.click();
  await expect(removeAlice).toHaveCount(0);

  const saveRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname === "/api/honors/admin/config" && request.method() === "PUT"
  );
  await settings.getByRole("button", { name: "Save medal givers" }).click();
  expect((await saveRequest).postDataJSON()).toEqual({ medalGiverIds: [bob.id, carol.id] });
  await expect(settings.getByRole("status")).toHaveText("Medal giver access saved.");
});
