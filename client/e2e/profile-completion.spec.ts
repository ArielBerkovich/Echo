import { expect, test } from "@playwright/test";
import { apiRequestUrl, registerUser, uniqueSuffix } from "./helpers.js";

test.use({ timezoneId: "UTC", reducedMotion: "reduce" });

test("requires both dates, blocks the workspace until saved, and blurs navigation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.token", "profile-completion-token"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user: Record<string, unknown> = {
    id: "profile-completion-member", username: "member", displayName: "Member", isAdmin: false,
    onboarded: true, birthday: null, birthYear: null, organizationStartDate: null,
  };
  let savedPayload;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users") return route.fulfill({ json: { users: [user], hasMore: false } });
    if (path === "/api/workspace") return route.fulfill({ json: { workspace: { name: "Acme", logoUrl: null } } });
    if (path === "/api/users/me" && route.request().method() === "PATCH") {
      savedPayload = route.request().postDataJSON();
      Object.assign(user, savedPayload);
      return route.fulfill({ json: { user } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto("/");
  const modal = page.getByTestId("profile-completion-modal");
  await expect(modal).toBeVisible();
  await expect(modal.locator(".profile-completion-description")).toHaveText(
    "Add your date of birth and the date you joined Acme to continue. Your date of birth and age will be shown on your profile.",
  );
  const birthday = modal.getByLabel("Date of birth");
  const joined = modal.getByLabel("Date you joined Acme");
  const save = modal.getByRole("button", { name: "Save and continue" });
  await expect(birthday).toHaveAttribute("required", "");
  await expect(joined).toHaveAttribute("required", "");
  await expect(save).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(modal).toBeVisible();

  const backdropDetails = await page.locator(".profile-completion-backdrop").evaluate((backdrop) => {
    const rect = document.querySelector('[data-testid="recent-channels-trigger"]')!.getBoundingClientRect();
    const topElement = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const style = getComputedStyle(backdrop);
    return {
      zIndex: Number(style.zIndex),
      filter: style.backdropFilter,
      navigationCovered: topElement?.closest(".profile-completion-backdrop") === backdrop,
    };
  });
  expect(backdropDetails.zIndex).toBeGreaterThan(101);
  expect(backdropDetails.filter).toContain("blur");
  expect(backdropDetails.navigationCovered).toBe(true);

  await birthday.fill("2000-05-24");
  await expect(save).toBeDisabled();
  await joined.fill("2020-05-24");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(modal).toHaveCount(0);
  expect(savedPayload).toEqual({ birthday: "05-24", birthYear: 2000, organizationStartDate: "2020-05-24" });
});

test("uses organization wording when no workspace name is configured", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.token", "profile-completion-fallback-token"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user = {
    id: "profile-completion-fallback-member", username: "member", displayName: "Member", isAdmin: false,
    onboarded: true, birthday: null, birthYear: null, organizationStartDate: null,
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users") return route.fulfill({ json: { users: [user], hasMore: false } });
    if (path === "/api/workspace") return route.fulfill({ json: { workspace: { name: "  ", logoUrl: null } } });
    return route.fulfill({ json: {} });
  });

  await page.goto("/");
  const modal = page.getByTestId("profile-completion-modal");
  await expect(modal.locator(".profile-completion-description")).toHaveText(
    "Add your date of birth and the date you joined the organization to continue. Your date of birth and age will be shown on your profile.",
  );
  await expect(modal.getByLabel("Date you joined the organization")).toBeVisible();
});

test("an admin with missing dates is exempt from profile completion", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("echo.token", "admin-profile-token"));
  await page.routeWebSocket("**/socket.io/**", () => {});
  const user = {
    id: "profile-completion-admin", username: "admin", displayName: "Admin", isAdmin: true,
    onboarded: true, birthday: null, birthYear: null, organizationStartDate: null,
  };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { user } });
    if (path === "/api/users") return route.fulfill({ json: { users: [user], hasMore: false } });
    if (path === "/api/workspace") return route.fulfill({ json: { workspace: { name: "Echo", logoUrl: null } } });
    return route.fulfill({ json: {} });
  });

  await page.goto("/");
  await expect(page.getByTestId("app-root")).toBeVisible();
  await expect(page.getByTestId("profile-completion-modal")).toHaveCount(0);
});

test("RHSSO account creation keeps both choices disabled until both dates are entered", async ({ page }) => {
  await page.route("**/api/auth/setup-status", (route) => route.fulfill({ json: { needsSetup: false, rhssoEnabled: true } }));
  await page.route("**/api/auth/migration/status", (route) => route.fulfill({
    json: { status: "identity_verified", targetType: "rhsso", target: { username: "new.member", identityLabel: "New Member" } },
  }));
  await page.goto("/#rhsso_creation=pending");

  const modal = page.getByTestId("creation-migration-modal");
  await expect(modal).toBeVisible();
  const bringHistory = modal.getByRole("button", { name: "Bring history from an old account" });
  const createAccount = modal.getByRole("button", { name: "Create a new Echo account" });
  await expect(bringHistory).toBeDisabled();
  await expect(createAccount).toBeDisabled();
  await modal.getByLabel("Date of birth").fill("1994-06-12");
  await expect(bringHistory).toBeDisabled();
  await expect(createAccount).toBeDisabled();
  await modal.getByLabel("Date you joined the organization").fill("2021-09-06");
  await expect(bringHistory).toBeEnabled();
  await expect(createAccount).toBeEnabled();
});

test("public profiles expose birth date and tenure, and the API rejects clearing either date", async ({ page }) => {
  const username = `profile.dates${uniqueSuffix("profile").replace(/[^a-z0-9]/gi, "").slice(-12)}`;
  const created = await registerUser(page, { username, displayName: "Profile Dates" });
  const headers = { Authorization: `Bearer ${created.token}` };
  const profileResponse = await page.request.get(apiRequestUrl(`/api/users/${created.user.id}`), { headers });
  expect(profileResponse.ok()).toBeTruthy();
  const { user: profile } = await profileResponse.json();
  expect(profile).toMatchObject({
    birthday: "05-24",
    birthYear: 2000,
    organizationTenureYears: expect.any(Number),
  });
  expect(profile.age).toEqual(expect.any(Number));

  const publicUsersResponse = await page.request.get(apiRequestUrl("/api/users?limit=200"), { headers });
  expect(publicUsersResponse.ok()).toBeTruthy();
  const { users } = await publicUsersResponse.json();
  expect(users.find((user) => user.id === created.user.id)).toMatchObject({ birthday: "05-24", birthYear: 2000 });

  const clearBirthday = await page.request.patch(apiRequestUrl("/api/users/me"), {
    headers,
    data: { birthday: null, birthYear: null },
  });
  expect(clearBirthday.status()).toBe(400);
  const clearOrganizationDate = await page.request.patch(apiRequestUrl("/api/users/me"), {
    headers,
    data: { organizationStartDate: null },
  });
  expect(clearOrganizationDate.status()).toBe(400);
});

test("annual claims are atomic, retryable, and independent across celebrations", async ({ page }) => {
  const username = `celebration.claims${uniqueSuffix("claim").replace(/[^a-z0-9]/gi, "").slice(-12)}`;
  const created = await registerUser(page, { username, displayName: "Celebration Claims" });
  const headers = { Authorization: `Bearer ${created.token}` };
  const date = new Date().toISOString().slice(0, 10);
  const monthDay = date.slice(5);
  const startYear = monthDay === "02-29" ? 2020 : 2021;
  const saved = await page.request.patch(apiRequestUrl("/api/users/me"), {
    headers,
    data: { birthday: monthDay, birthYear: 2000, organizationStartDate: `${startYear}-${monthDay}` },
  });
  expect(saved.ok()).toBeTruthy();

  const firstId = "a".repeat(32);
  const secondId = "b".repeat(32);
  const claim = async (kind: string, claimId: string) => {
    const response = await page.request.post(apiRequestUrl(`/api/users/me/${kind}`), {
      headers,
      data: { date, claimId },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).show;
  };
  const results = await Promise.all([
    claim("birthday-celebration", firstId),
    claim("birthday-celebration", secondId),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
  const winner = results[0] ? firstId : secondId;
  const loser = results[0] ? secondId : firstId;
  expect(await claim("birthday-celebration", winner)).toBe(true);
  expect(await claim("birthday-celebration", loser)).toBe(false);
  expect(await claim("organization-anniversary", loser)).toBe(true);
  expect(await claim("organization-anniversary", winner)).toBe(false);
});
