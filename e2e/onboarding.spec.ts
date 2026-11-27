import { expect, test, type Page } from "@playwright/test";

const password = "ManaraDemo2026!";
const guideButton = "دليل المستخدم";

async function login(page: Page, role: "teacher" | "student" | "admin", email: string) {
  await page.goto("/#login-" + role);
  await page.getByLabel("اسم المستخدم").fill(email);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(page.locator("aside .exit")).toBeVisible();
}

async function logout(page: Page) {
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await expect(page.getByLabel("اسم المستخدم")).toBeVisible();
}

async function closeTour(page: Page, label: string, status: string) {
  const saved = page.waitForResponse((response) =>
    response.url().endsWith("/api/me/onboarding") && response.request().method() === "PUT",
  );
  await page.getByRole("dialog").getByRole("button", { name: label }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status });
  await expect(page.getByRole("dialog")).toBeHidden();
}

test("teachers and students get their own persistent, responsive guide and admins are excluded", async ({ page, request }) => {
  const auth = await request.post("/api/login", {
    data: { email: "admin@manara.test", password, role: "admin" },
  });
  expect(auth.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await auth.json()).token };
  const suffix = crypto.randomUUID();
  const teacher = `guide-teacher-${suffix}@manara.test`;
  const student = `guide-student-${suffix}@manara.test`;
  const ids = await Promise.all(([["teacher", teacher], ["student", student]] as const).map(async ([role, email]) => {
    const created = await request.post("/api/admin/users", { headers, data: { role, email, name: role, password } });
    expect(created.ok()).toBe(true);
    return (await created.json()).id;
  }));
  const course = await request.post("/api/admin/courses", {
    headers, data: { title: "Guide course " + suffix, description: "Onboarding fixture", teacher_id: ids[0], students: [ids[1]] },
  });
  expect(course.ok()).toBe(true);

  await login(page, "teacher", teacher);
  const tour = page.getByRole("dialog");
  await expect(tour.getByRole("heading", { name: "لوحة المدرّس" })).toBeVisible();
  await expect(tour).toHaveAttribute("dir", "rtl");
  await expect(tour.getByRole("progressbar")).toHaveAttribute("max", "8");
  await expect(tour.locator(".guide-spotlight")).toBeVisible();
  await tour.getByRole("button", { name: "التالي" }).click();
  await expect(tour.getByText("الخطوة 2 من 8")).toBeVisible();
  await tour.getByRole("button", { name: "السابق" }).click();
  await expect(tour.getByRole("heading", { name: "لوحة المدرّس" })).toBeVisible();
  await closeTour(page, "تخطي الجولة", "skipped");

  await logout(page);
  await login(page, "teacher", teacher);
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: guideButton }).click();
  await expect(page.getByRole("heading", { name: guideButton })).toBeVisible();
  await expect(page.locator(".guide-section-card")).toHaveCount(8);
  await page.screenshot({ path: test.info().outputPath("teacher-guide-rtl.png") });
  await page.setViewportSize({ width: 820, height: 940 });
  expect(await page.locator(".guide-center").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "إعادة الجولة" }).click();
  await expect(tour.getByRole("heading", { name: "لوحة المدرّس" })).toBeVisible();
  await tour.press("Escape");
  await expect(page.getByRole("heading", { name: guideButton })).toBeVisible();
  await page.getByRole("searchbox").fill("unmatched feature");
  await expect(page.getByText("لا توجد نتائج مطابقة.")).toBeVisible();
  await page.getByRole("searchbox").fill("question bank");
  const bank = page.locator(".guide-section-card").filter({ hasText: "بنك الأسئلة" });
  await bank.getByRole("button", { name: "انتقل إلى القسم" }).click();
  await expect(page.getByRole("heading", { name: "بنك الأسئلة" })).toBeVisible();

  await logout(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "student", student);
  await expect(tour.getByRole("heading", { name: "لوحة الطالب" })).toBeVisible();
  await tour.getByRole("button", { name: "English" }).click();
  await expect(tour).toHaveAttribute("dir", "ltr");
  await expect(page.locator('[data-guide-target="dashboard"]')).toBeVisible();
  await expect(tour.locator(".guide-spotlight")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("student-tour-mobile-ltr.png") });
  for (let step = 1; step <= 9; step++) {
    await expect(tour.getByText(`Step ${step} of 9`)).toBeVisible();
    const bounds = await tour.locator(".guide-tour-card").boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(844);
    if (step < 9) await tour.getByRole("button", { name: "Next" }).click();
  }
  await expect(tour.getByText("100%")).toBeVisible();
  await closeTour(page, "Finish", "completed");
  await logout(page);
  await login(page, "student", student);
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: guideButton }).click();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.locator(".guide-center")).toHaveAttribute("dir", "ltr");
  await expect(page.locator(".guide-section-card")).toHaveCount(9);
  expect(await page.locator(".guide-center").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole("searchbox").fill("flashcards");
  await expect(page.getByRole("heading", { name: "Flashcards and study tools" })).toBeVisible();
  await page.locator(".guide-section-card").filter({ hasText: "Flashcards and study tools" })
    .getByRole("button", { name: "Go to section" }).click();
  await expect(page.getByRole("heading", { name: "مكتبة الدراسة" })).toBeVisible();

  await logout(page);
  await login(page, "admin", "admin@manara.test");
  await expect(tour).toHaveCount(0);
  await expect(page.getByRole("button", { name: guideButton })).toHaveCount(0);
  await page.goto("/#guide");
  await expect(page).toHaveURL(/#overview$/);
  await expect(page.locator(".guide-center")).toHaveCount(0);
});
