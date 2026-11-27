import { test, expect } from "@playwright/test";
import { dismissInitialTour } from "./guide-fixtures";
test("teacher review and analytics; student downloads and practices offline", async ({
  page,
  context,
}) => {
  test.setTimeout(150_000);
  async function login(alias: string) {
    await expect(page.getByLabel("اسم المستخدم")).toBeVisible();
    const role = alias.startsWith("student") ? "student" : alias;
    if (role === "teacher" || role === "student")
      await page
        .getByRole("button", { name: role === "teacher" ? "مدرّس" : "طالب", exact: true })
        .click();
    await page.getByLabel("اسم المستخدم").fill(alias + "@manara.test");
    await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
    await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
    await expect(
      page.getByText("أساسيات SQL وقواعد البيانات").first(),
    ).toBeVisible();
    await dismissInitialTour(page);
  }
  await page.goto("/");
  await login("teacher");
  await page.screenshot({
    path: test.info().outputPath("teacher-dashboard.png"),
  });
  await page
    .locator("aside")
    .getByRole("button", { name: "المواد التعليمية" })
    .click();
  await page.getByRole("button", { name: "إضافة مادة تعليمية" }).click();
  const title = "مادة اختبار " + crypto.randomUUID();
  const upload = page.getByRole("dialog", { name: "إضافة مادة تعليمية" });
  await upload.getByLabel("العنوان", { exact: true }).fill(title);
  await upload.getByLabel("الموضوع", { exact: true }).fill("الاستعلام");
  await upload
    .getByLabel("أو أدخل النص")
    .fill("تقرأ SELECT البيانات من جدول. مثال " + title);
  await upload.getByRole("button", { name: "استخراج المقاطع" }).click();
  await expect(page.getByText("تم استخراج النص وحفظ المقاطع.")).toBeVisible();
  await page.getByRole("button", { name: "توليد المسودات" }).click();
  await expect(page.getByText(/أضيفت 1 مسودات/)).toBeVisible();
  await page
    .locator("aside")
    .getByRole("button", { name: "مراجعة الأسئلة" })
    .click();
  const drafts = page
    .locator("summary")
    .filter({ hasText: "أي أمر يقرأ البيانات من جدول؟" });
  const before = await drafts.count();
  await drafts.last().click();
  await page.getByRole("button", { name: "اعتماد التعديل" }).last().click();
  await expect(drafts).toHaveCount(before - 1);
  await page
    .locator("aside")
    .getByRole("button", { name: "الاختبارات", exact: true })
    .click();
  await page.locator("summary").getByText("إنشاء تلقائي من bank الأسئلة (متقدم)", { exact: true }).click();
  const traditional = page.locator("form").filter({
    has: page.getByRole("heading", { name: "إنشاء نسخ امتحانية (تقليدي)" }),
  });
  await traditional.getByLabel("عنوان الاختبار", { exact: true }).fill("اختبار متوازن " + title);
  for (const topic of ["الاستعلام", "الربط", "التجميع"]) {
    const fieldset = traditional
      .locator("fieldset")
      .filter({ has: page.locator("legend", { hasText: topic }) });
    await fieldset.getByLabel("فهم").fill("2");
    await fieldset.getByLabel("تطبيق").fill("2");
    await fieldset.getByLabel("تحليل").fill("1");
  }
  await traditional.getByRole("button", { name: "إنشاء النسخ", exact: true }).click();
  await expect(page.getByText("متوسط Jaccard")).toBeVisible({ timeout: 35_000 });
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await login("student1");
  await page
    .locator("aside")
    .getByRole("button", { name: "مكتبة الدراسة" })
    .click();
  await page.getByRole("button", { name: "تنزيل الكتاب" }).first().click();
  await expect(page.getByText("بطاقات المراجعة")).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: "فتح الكتاب" }).click();
  await page
    .getByRole("button", { name: "SELECT", exact: true })
    .last()
    .click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath("offline-mobile.png") });
  await expect(page.getByText(/صحيح\./)).toBeVisible();
  await expect(page.getByText(/بانتظار المزامنة: 1/)).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText(/بانتظار المزامنة: 0/)).toBeVisible();
  await context.setOffline(true);
  const reopened = await context.newPage();
  await reopened.goto("/");
  await expect(reopened.getByRole("button", { name: "فتح الكتاب" })).toBeVisible();
  await reopened.close();
});


