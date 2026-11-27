import { test, expect, type Page } from "@playwright/test";
import { dismissInitialTour } from "./guide-fixtures";

const password = "ManaraDemo2026!";

async function login(page: Page, role: "student" | "teacher", email: string) {
  await page.goto("/");
  await page
    .getByRole("button", { name: role === "teacher" ? "مدرّس" : "طالب" })
    .click();
  await page.getByLabel("اسم المستخدم").fill(email);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(
    page.getByRole("heading", { name: "أساسيات SQL وقواعد البيانات", exact: true }),
  ).toBeVisible();
  await dismissInitialTour(page);
}

async function openExams(page: Page) {
  await page
    .locator("aside")
    .getByRole("button", { name: "الاختبارات", exact: true })
    .click();
}

test("opening an exam hides every app button, blocks clipboard and submits on exit", async ({
  page,
  request,
}) => {
  const loginResponse = await request.post("/api/login", {
    data: { role: "teacher", email: "teacher@manara.test", password },
  });
  expect(loginResponse.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await loginResponse.json()).token };
  expect((await request.post("/api/courses/1/exams/1/start", { headers })).ok()).toBe(true);
  await login(page, "student", "student1@manara.test");
  await openExams(page);
  await page.getByRole("button", { name: "فتح الاختبار" }).first().click();

  const overlay = page.locator(".exam-lock");
  await expect(overlay).toBeVisible();
  await expect(page.locator("aside")).toBeHidden();
  await expect(page.locator("body")).toHaveClass(/exam-locked/);
  expect(await overlay.getByRole("button").count()).toBe(0);

  const blocked = await page.evaluate(() => {
    const results: boolean[] = [];
    for (const type of ["copy", "cut", "paste", "contextmenu", "selectstart"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      document.querySelector(".exam-lock")!.dispatchEvent(event);
      results.push(event.defaultPrevented);
    }
    return results;
  });
  expect(blocked).toEqual([true, true, true, true, true]);

  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.getByRole("alertdialog")).toContainText(
    "تم خروجك من الامتحان وتم تسليم امتحانك",
  );
  await expect(page.locator("body")).not.toHaveClass(/exam-locked/);
  await expect(page.getByText("تم تسليم الاختبار")).toBeVisible();
});

test("teacher per-question time auto-advances and finally submits", async ({
  page,
  request,
}) => {
  await login(page, "teacher", "teacher@manara.test");
  const token = await page.evaluate(() => sessionStorage.getItem("manara-token"));
  const title = "اختبار مؤقت " + crypto.randomUUID();
  const created = await request.post("/api/courses/1/exams", {
    headers: { Authorization: "Bearer " + token },
    data: {
      title,
      minutes: 2,
      seconds_per_question: 2,
      points: 1,
      students: 5,
      counts: { الاستعلام: { فهم: 2 } },
    },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json();
  expect((await request.post(`/api/courses/1/exams/${id}/start`, {
    headers: { Authorization: "Bearer " + token },
  })).ok()).toBe(true);

  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await login(page, "student", "student1@manara.test");
  await openExams(page);
  await page
    .locator(".card.row")
    .filter({ hasText: title })
    .getByRole("button", { name: "فتح الاختبار" })
    .click();

  const overlay = page.locator(".exam-lock");
  await expect(overlay).toContainText("السؤال 1 من 2");
  await expect(overlay).toContainText("السؤال 2 من 2", { timeout: 10000 });
  await expect(page.getByText("تم تسليم الاختبار")).toBeVisible({
    timeout: 10000,
  });
});
