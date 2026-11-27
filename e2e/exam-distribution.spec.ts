import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, role: "teacher" | "student") {
  const email = (role === "teacher" ? "teacher" : "student1") + "@manara.test";
  const bootstrap = await page.request.post("/api/login", { data: { email, password: "ManaraDemo2026!", role } });
  expect(bootstrap.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await bootstrap.json()).token };
  expect((await page.request.put("/api/me/onboarding", { headers, data: { status: "skipped" } })).ok()).toBe(true);
  await page.request.post("/api/logout", { headers });
  await page.goto("/#login-" + role);
  await page.getByLabel("اسم المستخدم").fill(email);
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(page.locator("aside .exit")).toBeVisible();
  await page.locator("aside").getByRole("button", { name: "الاختبارات", exact: true }).click();
}

test("teacher sends bank questions by type and the assigned student can open the exam", async ({ page, browser }) => {
  await login(page, "teacher");
  const exam = page.getByRole("form", { name: "اختبار من بنك الأسئلة حسب النوع" });
  const title = "اختبار موزّع حسب النوع " + crypto.randomUUID();
  const preview = exam.getByRole("button", { name: "معاينة الاختبار" });
  const submit = page.getByRole("button", { name: "إنشاء وإرسال الاختبار" });
  await exam.getByLabel("اسم اختبار البنك").fill(title);
  await exam.getByLabel("عدد الطلاب المستلمين").fill("2");
  await exam.getByLabel("إنشائي", { exact: true }).fill("100");
  await expect(exam.getByText(/يتجاوز المتاح/)).toBeVisible();
  await preview.click();
  await expect(submit).toHaveCount(0);
  await exam.getByLabel("إنشائي", { exact: true }).fill("3");
  await exam.getByLabel("صح وخطأ", { exact: true }).fill("5");
  await exam.getByLabel("اختيار من متعدد", { exact: true }).fill("5");
  await expect(exam.getByText("إجمالي الأسئلة: 13")).toBeVisible();
  await preview.click();
  await expect(page.getByRole("region", { name: "معاينة نموذج الطالب" })).toContainText("13 سؤال");
  await submit.click();
  await expect(page.getByText("أُرسلت نماذج الاختبار وبدأ المؤقّت.")).toBeVisible();
  await expect(submit).toBeDisabled();
  const student = await browser.newPage({ baseURL: new URL(page.url()).origin });
  await login(student, "student");
  const assigned = student.locator(".card.row").filter({ hasText: title });
  const open = assigned.getByRole("button", { name: "فتح الاختبار" });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(student.getByRole("dialog", { name: "الاختبار" })).toContainText("السؤال 1 من 13");
  await student.close();
});

test("teacher edits every bank field and confirms removal", async ({ page }) => {
  await login(page, "teacher");
  await page.locator("aside").getByRole("button", { name: "بنك الأسئلة", exact: true }).click();
  await page.locator("main > details > summary").first().click();
  const editor = page.locator("main > details[open]").first();
  const text = "سؤال بنك معدّل " + crypto.randomUUID();
  await editor.getByRole("textbox", { name: "السؤال", exact: true }).fill(text);
  await editor.getByLabel("نوع السؤال").selectOption("true_false");
  await editor.getByRole("textbox", { name: "الخيارات، خيار في كل سطر" }).fill("صحيح\nغير صحيح");
  await editor.getByLabel("الإجابة الصحيحة").fill("صحيح");
  await editor.getByLabel("المستوى").selectOption("تحليل");
  await editor.getByLabel("علامة السؤال").fill("9");
  await editor.getByRole("button", { name: "حفظ التعديل" }).click();
  const saved = page.locator("main > details").filter({ hasText: text });
  await expect(saved).toBeVisible();
  await expect(saved.getByLabel("علامة السؤال")).toHaveValue("9");
  await saved.getByRole("button", { name: "حذف السؤال" }).click();
  const confirmation = saved.getByRole("group", { name: "تأكيد حذف السؤال" });
  await confirmation.getByRole("button", { name: "إلغاء" }).click();
  await expect(saved).toBeVisible();
  await saved.getByRole("button", { name: "حذف السؤال" }).click();
  await confirmation.getByRole("button", { name: "تأكيد الحذف" }).click();
  await expect(saved).toHaveCount(0);
});

test("exam actions explain missing inputs and allow AI draft generation before enrollment", async ({ page }) => {
  await page.route("**/api/courses/1", async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ response, json: { ...data, exam_recipient_count: 0 } });
  });
  await login(page, "teacher");
  const bank = page.getByRole("form", { name: "اختبار من بنك الأسئلة حسب النوع" });
  await expect(bank.getByRole("button", { name: "معاينة الاختبار" })).toBeDisabled();
  await bank.getByLabel("إنشائي", { exact: true }).fill("1");
  const generate = bank.getByRole("button", { name: "توليد اختبار كامل بالذكاء الاصطناعي" });
  await generate.click();
  await expect(page.getByText("اختر مستوى صعوبة محددًا لتوليد الأسئلة.")).toBeVisible();
  await bank.getByLabel("صعوبة الاختبار").selectOption("فهم");
  await generate.click();
  await expect(page.getByText("فعّل الموافقة على استخدام المزوّد السحابي لبدء توليد الأسئلة.")).toBeVisible();
  await bank.getByLabel(/أوافق على إرسال مقتطفات/).check();
  await page.route("**/api/courses/1/exams/generate", route => route.fulfill({ json: { ids: [], next_offset: 4 } }));
  const posted = page.waitForRequest(request => request.url().endsWith("/exams/generate"));
  await generate.click();
  expect((await posted).postDataJSON()).toMatchObject({ kind: "open", count: 1, level: "فهم", cloud_consent: true });
  await expect(page.getByText(/لم تتوفر أدلة كافية/)).toBeVisible();

  await page.getByRole("button", { name: "+ إضافة السؤال", exact: true }).click();
  await expect(page.getByText("اكتب نص السؤال قبل إضافته.")).toBeVisible();
  await page.getByLabel("نص السؤال").fill("سؤال تجريبي");
  await page.getByRole("button", { name: "+ إضافة السؤال", exact: true }).click();
  await expect(page.getByText("أدخل خيارين مختلفين على الأقل، كل خيار في سطر.")).toBeVisible();
});
