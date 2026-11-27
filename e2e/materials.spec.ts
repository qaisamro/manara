import { expect, test, type Page } from "@playwright/test";
import { dismissInitialTour } from "./guide-fixtures";

const password = "ManaraDemo2026!";

async function openMaterials(page: Page, role: "teacher" | "student") {
  await page.goto("/#login-" + role);
  await page.getByLabel("اسم المستخدم").fill((role === "teacher" ? "teacher" : "student1") + "@manara.test");
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(page.locator("aside .exit")).toBeVisible();
  await dismissInitialTour(page);
  await page.locator("aside").getByRole("button", { name: "المواد التعليمية" }).click();
  return page.locator(".materials-center");
}

async function logOut(page: Page) {
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await expect(page.getByLabel("اسم المستخدم")).toBeVisible();
}

test("teacher uploads, previews and publishes; student searches, views and downloads responsive materials", async ({ page, request }) => {
  const admin = await request.post("/api/login", { data: { email: "admin@manara.test", password, role: "admin" } });
  expect(admin.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await admin.json()).token };
  const users = await (await request.get("/api/admin/users", { headers })).json();
  const archiveCourse = "Archive course " + crypto.randomUUID();
  const created = await request.post("/api/admin/courses", {
    headers, data: { title: archiveCourse, description: "Unenrolled course", teacher_id: users.find((user: { role: string }) => user.role === "teacher").id, students: [] },
  });
  expect(created.ok()).toBe(true);

  let materials = await openMaterials(page, "teacher");
  await expect(materials.getByRole("heading", { name: "المواد التعليمية" })).toBeVisible();
  await expect(materials).toHaveAttribute("dir", "rtl");
  const course = materials.locator(".materials-course").filter({ hasText: "أساسيات SQL وقواعد البيانات" });
  await expect(course).toBeVisible();
  await expect(materials.locator(".materials-course")).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath("materials-teacher-desktop.png") });
  await materials.locator(".materials-course").filter({ hasText: archiveCourse }).getByRole("button", { name: /عرض المواد/ }).click();
  await expect(materials.getByText("لا توجد مواد هنا بعد")).toBeVisible();
  await materials.locator(".materials-breadcrumbs").getByRole("button", { name: "المساقات" }).click();
  await course.getByRole("button", { name: /عرض المواد/ }).click();
  await expect(materials.locator(".materials-breadcrumbs")).toBeVisible();

  const title = "Reference " + crypto.randomUUID();
  const content = "ZephyrIndex is a distinctive storage reference. " + title;
  await materials.getByRole("button", { name: "إضافة مادة تعليمية", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("العنوان", { exact: true }).fill(title);
  await dialog.getByLabel("الموضوع").fill("Storage");
  await dialog.getByLabel("الوصف", { exact: true }).fill("Unique archive description");
  await dialog.getByLabel("ملف PDF أو TXT").setInputFiles({
    name: "reference.txt", mimeType: "text/plain", buffer: Buffer.from(content),
  });
  await expect(dialog.getByText(content)).toBeVisible();
  await dialog.getByLabel("نشر المادة للطلاب").uncheck();
  await dialog.getByRole("button", { name: "استخراج المقاطع" }).click();
  await expect(materials.locator(".materials-page")).toContainText(content);
  await expect(materials.getByRole("button", { name: "توليد المسودات" })).toBeVisible();
  await materials.getByRole("button", { name: "رجوع إلى المواد" }).click();
  await materials.getByRole("searchbox").fill("Unique archive description");
  await materials.getByRole("button", { name: "TXT", exact: true }).click();
  await materials.getByRole("button", { name: "عرض قائمة" }).click();
  const card = materials.locator(".materials-gallery.list .materials-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByText("مسودة")).toBeVisible();
  await card.getByRole("button", { name: "تعديل المادة" }).click();
  await dialog.getByLabel("نشر المادة للطلاب").check();
  await dialog.getByRole("button", { name: "حفظ التعديلات" }).click();
  await expect(card.getByText("منشورة")).toBeVisible();
  await logOut(page);

  await page.setViewportSize({ width: 820, height: 960 });
  materials = await openMaterials(page, "student");
  await expect(materials.getByRole("heading", { name: "موادي التعليمية" })).toBeVisible();
  await materials.getByRole("button", { name: "English", exact: true }).click();
  await expect(materials).toHaveAttribute("dir", "ltr");
  await expect(materials.getByRole("heading", { name: "Recently added" })).toBeVisible();
  await expect(materials.locator(".materials-course").filter({ hasText: archiveCourse })).toHaveCount(0);
  expect(await materials.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await materials.getByRole("searchbox").fill("Unique archive description");
  const studentCard = materials.locator(".materials-card").filter({ hasText: title });
  await expect(studentCard).toHaveCount(1);
  await expect(studentCard.getByRole("button", { name: "Edit material" })).toHaveCount(0);
  await expect(studentCard.getByRole("button", { name: "Delete material" })).toHaveCount(0);
  await studentCard.getByRole("button", { name: "Preview text" }).click();
  await expect(materials.locator(".materials-page")).toContainText(content);
  const download = page.waitForEvent("download");
  await materials.getByRole("button", { name: "Download original" }).click();
  expect((await download).suggestedFilename()).toBe("reference.txt");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: test.info().outputPath("materials-student-mobile.png") });
  await materials.locator(".materials-breadcrumbs").getByRole("button", { name: "Courses" }).click();
  await expect(materials.getByRole("heading", { name: "Continue studying" })).toBeVisible();
  await logOut(page);

  materials = await openMaterials(page, "teacher");
  await materials.getByRole("searchbox").fill(title);
  await materials.locator(".materials-card").filter({ hasText: title }).getByRole("button", { name: "حذف المادة" }).click();
  await expect(dialog.getByText(/ستُزال المادة/)).toBeVisible();
  await dialog.getByRole("button", { name: "حذف المادة" }).click();
  await expect(materials.getByText("لا توجد مواد مطابقة")).toBeVisible();
});
