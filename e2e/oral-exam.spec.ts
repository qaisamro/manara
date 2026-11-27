import { expect, test } from "@playwright/test";

test("written submission starts the oral interview and a voice transcript syncs after reconnect", async ({ page, context }) => {
  const password = "ManaraDemo2026!";
  const signIn = async (email: string, role: string) => {
    const login = await page.request.post("/api/login", { data: { email, password, role } });
    expect(login.ok()).toBe(true);
    return { Authorization: "Bearer " + (await login.json()).token };
  };
  const teacher = await signIn("teacher@manara.test", "teacher");
  const studentEmail = "student1@manara.test";
  const student = await signIn(studentEmail, "student");
  const title = "اختبار المقابلة " + crypto.randomUUID();
  const exam = await page.request.post("/api/courses/1/exams", {
    headers: teacher,
    data: {
      title, minutes: 10, points: 2, students: 1,
      questions: [{ text: "سؤال تحريري", kind: "open", answer: "الإجابة" }],
      oral: { enabled: true, count: 2, seconds: 60, points: 10, level: "تحليل", kinds: ["open"] },
    },
  });
  expect(exam.ok()).toBe(true);
  const examRoot = "/api/courses/1/exams/" + (await exam.json()).id;
  expect((await page.request.post(examRoot + "/start", { headers: teacher })).ok()).toBe(true);
  expect((await page.request.put("/api/me/onboarding", { headers: student, data: { status: "skipped" } })).ok()).toBe(true);
  await page.request.post("/api/logout", { headers: student });
  await page.addInitScript(() => {
    let attempts = 0;
    class SpeechStub {
      onerror?: (event: unknown) => void;
      onend?: () => void;
      onresult?: (event: unknown) => void;
      start() {
        setTimeout(() => {
          if (++attempts === 1) {
            this.onerror?.({ error: "not-allowed" });
            this.onend?.();
          } else {
            this.onresult?.({ results: [[{ transcript: "إجابة الطالب من الميكروفون" }]] });
          }
        }, 0);
      }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    }
    Object.defineProperty(window, "SpeechRecognition", { value: SpeechStub });
    speechSynthesis.speak = (utterance) => { document.documentElement.dataset.spoken = utterance.text; };
  });
  await page.goto("/#login-student");
  await page.getByLabel("اسم المستخدم").fill(studentEmail);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await page.locator("aside").getByRole("button", { name: "الاختبارات", exact: true }).click();
  await page.locator(".card.row").filter({ hasText: title }).getByRole("button", { name: "فتح الاختبار" }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "تسليم الاختبار", exact: true }).click();

  const panel = page.locator(".oral-interview");
  await expect(panel).toContainText("السؤال 1 / 2");
  await expect(panel.getByRole("timer")).toBeVisible();
  const first = await panel.getByRole("heading", { level: 3 }).textContent();
  await expect(page.locator("html")).toHaveAttribute("data-spoken", first ?? "");
  const mic = panel.getByRole("button", { name: "تشغيل الميكروفون" });
  await mic.click();
  await expect(panel.getByRole("alert")).toContainText("لم تمنح إذن الميكروفون");
  await mic.click();
  const transcript = "إجابة الطالب من الميكروفون";
  await expect(panel.getByRole("textbox", { name: "نص إجابتك" })).toHaveValue(transcript);
  await panel.getByRole("button", { name: "إيقاف الميكروفون" }).click();

  await context.setOffline(true);
  await panel.getByRole("button", { name: "إنهاء الإجابة" }).click();
  await expect(panel.getByRole("button", { name: "إعادة المحاولة" })).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "نص إجابتك" })).toHaveValue(transcript);
  await context.setOffline(false);
  await expect(panel).toContainText("السؤال 2 / 2");
  await expect(panel.getByRole("heading", { level: 3 })).not.toHaveText(first ?? "");
  await expect(panel.getByRole("textbox", { name: "نص إجابتك" })).toHaveValue("");
  await panel.getByRole("button", { name: "إنهاء الإجابة" }).click();
  await expect(panel).toContainText("تم تسليم المقابلة الشفوية للمراجعة");
  const report = await page.request.get(examRoot + "/oral-report", { headers: teacher });
  expect(report.ok()).toBe(true);
  expect((await report.json())[0].responses[0].transcript).toBe(transcript);
});
