import { expect, test, type APIRequestContext } from "@playwright/test";

async function account(request: APIRequestContext, role: "student" | "teacher") {
  const email = (role === "student" ? "student1" : "teacher") + "@manara.test";
  const reply = await request.post("/api/login", { data: { role, email, password: "ManaraDemo2026!" } });
  expect(reply.ok()).toBe(true);
  const headers = { Authorization: "Bearer " + (await reply.json()).token };
  expect((await request.put("/api/me/onboarding", { headers, data: { status: "skipped" } })).ok()).toBe(true);
  return { email, headers };
}

test("course assignment and offline chat synchronize after reconnect", async ({ page, context, request }) => {
  test.setTimeout(160_000);
  const teacher = await account(request, "teacher");
  const student = await account(request, "student");
  const material = await request.post("/api/courses/1/materials", {
    headers: teacher.headers, data: { title: "Recovery journal", topic: "Recovery", published: true,
      text: "The storage journal records database changes during crash recovery. Memory caches keep recent results available during expensive computation." },
  });
  expect(material.ok()).toBe(true);
  const created = await request.post("/api/courses/1/communication", {
    headers: teacher.headers, data: { kind: "assignment", title: "واجب المتصفح", body: "اكتب شرحًا مختصرًا" },
  });
  expect(created.ok()).toBe(true);
  await page.goto("/#login-student");
  await page.getByLabel("اسم المستخدم").fill(student.email);
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  const cached = page.waitForResponse((response) => response.url().endsWith("/offline-study") && response.ok(), { timeout: 45000 });
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await cached;
  await page.locator("aside").getByRole("button", { name: "تواصل المساق", exact: true }).click();
  await expect(page.getByRole("heading", { name: "واجب المتصفح" })).toBeVisible();
  await page.getByLabel("إجابتك").fill("إجابة الطالب");
  await page.getByRole("button", { name: "تسليم الواجب", exact: true }).click();
  await expect(page.getByText("إجابة الطالب", { exact: true }).last()).toBeVisible();
  await page.locator("aside").getByRole("button", { name: "المساعد التعليمي", exact: true }).click();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  const question = page.getByPlaceholder("اسأل عن محتوى المساق...");
  const log = page.getByRole("log");
  await question.fill("شو SELECT؟");
  await page.getByRole("button", { name: "إرسال السؤال", exact: true }).click();
  await expect(log.getByText("تقرأ SELECT البيانات من جدول.", { exact: true }).first()).toBeVisible();
  await expect(log.getByText("بانتظار المزامنة")).toBeVisible();
  const practice = "Create a practice exam on storage journal recovery";
  await question.fill(practice);
  await page.getByRole("button", { name: "إرسال السؤال", exact: true }).click();
  await expect(log.getByText("بانتظار المزامنة")).toHaveCount(2);
  await expect(log.getByText(/journal records database changes/).first()).toBeVisible();
  await page.reload();
  await expect(log.getByText("بانتظار المزامنة")).toHaveCount(2);
  const exam = await request.post("/api/courses/1/exams", {
    headers: teacher.headers, data: { title: "Private exam during disconnect", minutes: 10, points: 1, students: 1,
      questions: [{ kind: "open", text: "Explain how the storage journal records database changes during crash recovery.", answer: "Private marking key" }] },
  });
  expect(exam.ok()).toBe(true);
  await context.setOffline(false);
  await expect(log.getByText("تمت مراجعة أسئلة التدريب بعد المزامنة")).toBeVisible({ timeout: 45000 });
  await expect(log.getByText("بانتظار المزامنة")).toHaveCount(0);
  await expect(log.getByText(/journal records database changes/)).toHaveCount(0);
  await expect(log.getByText("Private marking key")).toHaveCount(0);
  const history = await request.get("/api/courses/1/chat", { headers: student.headers });
  expect((await history.json()).map((row: { query: string }) => row.query)).toEqual(["شو SELECT؟", practice]);
});

test("teacher posts from the responsive communication page", async ({ page, request }) => {
  const teacher = await account(request, "teacher");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#login-teacher");
  await page.getByLabel("اسم المستخدم").fill(teacher.email);
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await page.locator("aside").getByRole("button", { name: "تواصل المساق", exact: true }).click();
  const communication = page.locator(".communication");
  await expect(communication.getByRole("heading", { name: "الطلاب" })).toBeVisible();
  await communication.getByRole("button", { name: "منشور جديد" }).click();
  await expect(communication.getByLabel("العنوان")).toBeFocused();
  const title = "إعلان " + crypto.randomUUID();
  await communication.getByLabel("العنوان").fill(title);
  await communication.getByLabel("النص أو المرجع").fill("يرجى مراجعة المحاضرة الأولى.");
  await communication.getByRole("button", { name: "نشر", exact: true }).click();
  const post = communication.locator("article").filter({ hasText: title });
  await expect(post.getByRole("heading", { name: title })).toBeVisible();
  await expect(post.getByText("إعلان", { exact: true })).toBeVisible();
  await post.getByText("الردود").click();
  await post.getByLabel("تعليق أو رد").fill("مرجع إضافي للمحاضرة");
  await post.getByRole("button", { name: "إرسال الرد" }).click();
  await expect(post.getByText("مرجع إضافي للمحاضرة", { exact: true })).toBeVisible();
  expect(await communication.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await communication.locator(".communication-layout").evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" "))).toHaveLength(2);
});
