import { expect, test } from "@playwright/test";

test("only the result is shown after submit until the teacher publishes review", async ({ page, request }) => {
  const login = async (role: "teacher" | "student") => {
    const response = await request.post("/api/login", { data: {
      role, email: (role === "teacher" ? "teacher" : "student1") + "@manara.test", password: "ManaraDemo2026!",
    } });
    expect(response.ok()).toBe(true);
    return { Authorization: "Bearer " + (await response.json()).token };
  };
  const root = "/api/courses/1";
  const teacher = await login("teacher");
  const student = await login("student");
  const title = "اختبار مراجعة " + crypto.randomUUID();
  const prompt = "سؤال خاص بنسخة الطالب";
  const created = await request.post(root + "/exams", { headers: teacher, data: {
    title, minutes: 10, points: 2, students: 1,
    questions: [{ text: prompt, kind: "open", answer: "إجابة نموذجية محمية" }],
  } });
  expect(created.ok()).toBe(true);
  const examRoot = root + "/exams/" + (await created.json()).id;
  expect((await request.post(examRoot + "/start", { headers: teacher })).ok()).toBe(true);
  expect((await request.put("/api/me/onboarding", { headers: student, data: { status: "skipped" } })).ok()).toBe(true);
  await request.post("/api/logout", { headers: student });

  await page.goto("/#login-student");
  await page.getByLabel("اسم المستخدم").fill("student1@manara.test");
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await page.locator("aside").getByRole("button", { name: "الاختبارات", exact: true }).click();
  const row = page.locator(".card.row").filter({ hasText: title });
  await row.getByRole("button", { name: "فتح الاختبار" }).click();
  await page.getByRole("textbox", { name: /الإجابة عن السؤال/ }).fill("إجابتي المحفوظة");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "تسليم الاختبار", exact: true }).click();
  await expect(page.getByText("تم تسليم الاختبار", { exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "فتح الاختبار" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "مراجعة الاختبار" })).toHaveCount(0);
  await expect(page.getByText(prompt)).toHaveCount(0);
  expect((await request.patch(examRoot + "/review", { headers: teacher, data: { review_for_submitters: true } })).ok()).toBe(true);

  await row.getByRole("button", { name: "مراجعة الاختبار" }).click();
  const panel = page.getByRole("region", { name: "مراجعة الاختبار للقراءة فقط" });
  await expect(panel).toContainText(prompt);
  await expect(panel).toContainText("إجابتي المحفوظة");
  await expect(panel).not.toContainText("إجابة نموذجية محمية");

  expect((await request.patch(examRoot + "/review", { headers: teacher, data: { review_for_submitters: false } })).ok()).toBe(true);
  await expect(panel).toHaveCount(0);
  await expect(row.getByRole("button", { name: "مراجعة الاختبار" })).toHaveCount(0);
});
