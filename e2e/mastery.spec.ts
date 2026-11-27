import { expect, test } from "@playwright/test";

test("guided tutor and mastery remain usable offline and sync verified practice", async ({ page, context, request }) => {
  test.setTimeout(160_000);
  const credentials = { email: "student1@manara.test", password: "ManaraDemo2026!", role: "student" };
  const known = await request.post("/api/login", { data: credentials });
  expect(known.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await known.json()).token };
  expect((await request.put("/api/me/onboarding", { headers, data: { status: "skipped" } })).ok()).toBe(true);
  await page.goto("/#login-student");
  await page.getByLabel("اسم المستخدم").fill(credentials.email);
  await page.getByLabel("كلمة المرور").fill(credentials.password);
  const prepared = page.waitForResponse((r) => r.url().endsWith("/offline-study") && r.ok(), { timeout: 45000 });
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await prepared;
  const nav = page.locator("aside");
  await nav.getByRole("button", { name: "خريطة الإتقان", exact: true }).click();
  await expect(page.getByRole("heading", { name: "خريطة الإتقان", exact: true })).toBeVisible();
  await expect(page.locator(".mastery-concept[data-state=insufficient]").first()).toBeVisible();
  await page.locator(".mastery").getByRole("button", { name: "English", exact: true }).click();
  await expect(page.locator(".mastery")).toHaveAttribute("dir", "ltr");
  await page.locator(".mastery").getByRole("button", { name: "العربية", exact: true }).click();

  await nav.getByRole("button", { name: "المساعد التعليمي", exact: true }).click();
  await page.getByText("خيارات المساعد", { exact: true }).click();
  await page.getByRole("radio", { name: /Guided learning/ }).check();
  await page.getByLabel("سؤالك").fill("كيف يعمل SELECT؟");
  await page.getByRole("button", { name: "إرسال السؤال", exact: true }).click();
  const log = page.getByRole("log");
  await expect(log.getByRole("button", { name: "تلميح آخر" })).toBeVisible();
  await expect(log.locator("blockquote")).toHaveCount(0);
  await log.getByRole("button", { name: "تلميح آخر" }).click();
  await expect(log.getByText(/ارجع إلى الجزء/)).toBeVisible();
  await log.getByRole("button", { name: "عرض الحل" }).click();
  await expect(log.locator("blockquote").last()).toBeVisible();

  await nav.getByRole("button", { name: "مكتبة الدراسة", exact: true }).click();
  await page.getByRole("button", { name: "تنزيل الكتاب", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "التدريبات", exact: true })).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.getByRole("button", { name: "SELECT", exact: true }).last().click();
  await expect(page.getByText(/بانتظار المزامنة: 1/)).toBeVisible();
  await nav.getByRole("button", { name: "خريطة الإتقان", exact: true }).click();
  await expect(page.getByText(/تقدير محلي/)).toBeVisible();
  await expect(page.getByText(/بانتظار المزامنة/)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText(/تقدير محلي/)).toHaveCount(0, { timeout: 45000 });
  await expect(page.getByText(/1 محاولة/)).toBeVisible();
  const mastery = await request.get("/api/courses/1/mastery", { headers });
  expect((await mastery.json()).facts).toHaveLength(1);
});

test("teacher views the class heatmap and opens the corresponding bank concept", async ({ page, request }) => {
  const credentials = { email: "teacher@manara.test", password: "ManaraDemo2026!", role: "teacher" };
  const known = await request.post("/api/login", { data: credentials });
  expect(known.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await known.json()).token };
  expect((await request.put("/api/me/onboarding", { headers, data: { status: "skipped" } })).ok()).toBe(true);
  await page.goto("/#login-teacher");
  await page.getByLabel("اسم المستخدم").fill(credentials.email);
  await page.getByLabel("كلمة المرور").fill(credentials.password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await page.locator("aside").getByRole("button", { name: "خريطة الإتقان", exact: true }).click();
  const map = page.locator(".mastery");
  await expect(map.getByRole("heading", { name: "خريطة أداء الصف" })).toBeVisible();
  await expect(map.getByRole("table").getByRole("row")).toHaveCount(6);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(map.getByRole("region", { name: "أداء الطلاب حسب المفهوم" })).toBeVisible();
  const viewportFits = await map.evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  expect(viewportFits).toBe(true);
  await map.getByRole("table").getByRole("button", { name: "الاستعلام", exact: true }).click();
  await map.getByRole("button", { name: "أسئلة المفهوم" }).click();
  await expect(page.getByRole("heading", { name: "بنك الأسئلة", exact: true })).toBeVisible();
  await expect(page.locator("main > details > summary").first()).toContainText("الاستعلام");
});
