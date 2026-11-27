import { test, expect } from "@playwright/test";
import { dismissInitialTour } from "./guide-fixtures";

const password = "ManaraDemo2026!";

async function attempt(
  page: import("@playwright/test").Page,
  hash: string,
  roleButton: string | null,
  email: string,
  success: boolean,
  expectedNav?: string[],
) {
  await page.goto("/" + hash);
  if (roleButton)
    await page.getByRole("button", { name: roleButton, exact: true }).click();
  await page.getByLabel("اسم المستخدم").fill(email);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  if (success) {
    await expect(
      page.getByText("أساسيات SQL وقواعد البيانات").first(),
    ).toBeVisible();
    await dismissInitialTour(page);
    if (expectedNav) {
      const labels = (
        await page.locator("aside .nav button").allTextContents()
      ).map((label) => label.trim());
      expect(labels).toEqual(expectedNav);
    }
  } else {
    await expect(page.getByRole("alert")).toContainText("هذا الدور");
    expect(await page.evaluate(() => sessionStorage.getItem("manara-token"))).toBeNull();
  }
}

test("role selector enforces matching account and admin has a dedicated portal", async ({
  page,
}) => {
  await attempt(page, "", "طالب", "teacher@manara.test", false);
  await attempt(page, "#login-teacher", null, "student1@manara.test", false);
  await attempt(page, "#login-admin", null, "teacher@manara.test", false);
  await attempt(page, "#login-admin", null, "admin@manara.test", true, [
    "نظرة عامة",
    "المساقات",
    "الطلاب",
    "المدرّسون",
    "الإعدادات",
    "مصادر التعلم",
  ]);
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await expect(page.getByLabel("اسم المستخدم")).toBeVisible();
  await attempt(page, "", "مدرّس", "teacher@manara.test", true, [
    "نظرة عامة",
    "المواد التعليمية",
    "مراجعة الأسئلة",
    "بنك الأسئلة",
    "الاختبارات",
    "تواصل المساق",
    "المساعد التعليمي",
    "مصادر التعلم",
  ]);
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await expect(page.getByLabel("اسم المستخدم")).toBeVisible();
  await attempt(page, "", "طالب", "student1@manara.test", true, [
    "نظرة عامة",
    "المواد التعليمية",
    "الاختبارات",
    "تواصل المساق",
    "المساعد التعليمي",
    "مكتبة الدراسة",
    "مصادر التعلم",
  ]);
});

test("student opens the course chat and gets a sourced answer", async ({ page }) => {
  await attempt(page, "", "طالب", "student1@manara.test", true);
  await page.getByRole("button", { name: "محادثة مساق أساسيات SQL وقواعد البيانات" }).click();
  await expect(page.getByRole("heading", { name: "محادثة مساق أساسيات SQL وقواعد البيانات" })).toBeVisible();
  await page.getByLabel("سؤالك").fill("شو SELECT؟");
  await page.getByRole("button", { name: "إرسال السؤال" }).click();
  await expect(page.getByRole("log").locator("blockquote").last()).toHaveText("تقرأ SELECT البيانات من جدول.");
});

test("expired token returns to login instead of a broken dashboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    sessionStorage.setItem("manara-token", "expired-token");
    sessionStorage.setItem(
      "manara-profile",
      JSON.stringify({
        user: { id: 1, name: "مدير العرض", role: "admin" },
        courses: [{ id: 1, title: "أساسيات SQL وقواعد البيانات" }],
      }),
    );
  });
  await page.reload();
  await expect(page.locator(".landing-v14")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("انتهت الجلسة");
  expect(
    await page.evaluate(() => sessionStorage.getItem("manara-token")),
  ).toBeNull();
});

test("twelve-hour token is rejected locally before calling the API", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    sessionStorage.setItem("manara-token", "fresh-but-old-token");
    sessionStorage.setItem(
      "manara-token-at",
      String(Date.now() - 13 * 60 * 60 * 1000),
    );
  });
  await page.reload();
  await expect(page.locator(".landing-v14")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("انتهت الجلسة");
  expect(
    await page.evaluate(() => sessionStorage.getItem("manara-token")),
  ).toBeNull();
});
