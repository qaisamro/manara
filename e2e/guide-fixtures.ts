import { expect, type Page } from "@playwright/test";

export async function dismissInitialTour(page: Page) {
  const pending = await page.evaluate(() => {
    const profile = JSON.parse(sessionStorage.getItem("manara-profile") ?? "null");
    return profile && profile.user.role !== "admin" && profile.user.onboarding_status === null;
  });
  if (pending) {
    const tour = page.getByRole("dialog");
    const saved = page.waitForResponse((response) =>
      response.url().endsWith("/api/me/onboarding") && response.request().method() === "PUT",
    );
    await tour.getByRole("button", { name: "تخطي الجولة" }).click();
    expect((await saved).ok()).toBe(true);
    await expect(tour).toBeHidden();
  }
}
