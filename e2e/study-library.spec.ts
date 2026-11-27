import { expect, test, type Page } from "@playwright/test";
import { dismissInitialTour } from "./guide-fixtures";

async function student(page: Page) {
  await page.goto("/#login-student");
  await page.getByLabel("اسم المستخدم").fill("student1@manara.test");
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  await page.getByRole("button", { name: /تسجيل الدخول/ }).click();
  await expect(page.locator("aside .exit")).toBeVisible();
  await dismissInitialTour(page);
}

async function chat(page: Page, query: string) {
  await page.locator("aside").getByRole("button", { name: "المساعد التعليمي" }).click();
  await page.getByLabel("سؤالك").fill(query);
  const sent = page.waitForResponse((response) => response.url().endsWith("/api/courses/1/chat/stream") && response.request().method() === "POST");
  await page.getByRole("button", { name: "إرسال السؤال" }).click();
  const result = await sent;
  expect(result.ok()).toBe(true);
  expect(await result.text()).toContain("event: done");
  await expect(page.getByRole("log").locator("blockquote").last()).toBeVisible();
}

test("books install individually and stay available offline, while chat uses course sources in either state", async ({ page, context }) => {
  await student(page);
  const nav = page.locator("aside");
  const installed = page.getByRole("region", { name: "الكتب المثبتة" });
  const available = page.getByRole("region", { name: "الكتب المتاحة" });
  await nav.getByRole("button", { name: "مكتبة الدراسة" }).click();
  await expect(installed.getByText("لا توجد كتب مثبتة بعد")).toBeVisible();
  await chat(page, "شو SELECT؟");
  await nav.getByRole("button", { name: "مكتبة الدراسة" }).click();
  await expect(available.getByRole("button", { name: "تنزيل الكتاب" })).toHaveCount(3);
  await available.getByRole("button", { name: "تنزيل الكتاب" }).first().click();
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(1);
  const opened = page.getByRole("region", { name: "الكتب المثبتة" }).getByRole("heading", { level: 3 }).first();
  const title = await opened.textContent();
  expect(title).toBeTruthy();
  await available.getByRole("button", { name: "تنزيل الكتاب" }).first().click();
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(2);
  await expect(available.getByText("تم التثبيت")).toHaveCount(2);
  await chat(page, "شو INNER JOIN؟");
  await nav.getByRole("button", { name: "مكتبة الدراسة" }).click();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  await context.setOffline(true);
  await page.reload();
  await expect(available).toHaveCount(0);
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(2);
  await installed.locator(".study-book").filter({ hasText: title! })
    .getByRole("button", { name: "فتح الكتاب" }).click();
  await expect(page.getByRole("heading", { name: "بطاقات المراجعة" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await installed.locator(".study-book").filter({ hasText: title! })
    .getByRole("button", { name: "إزالة من الكتب المثبتة" }).click();
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(1);
  await page.reload();
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(1);
  await context.setOffline(false);
});

test("corrupt, failed and cancelled transfers do not replace legacy downloads or create partial books", async ({ page, context }) => {
  await student(page);
  const old = await page.evaluate(async () => {
    const token = sessionStorage.getItem("manara-token");
    const response = await fetch("/api/courses/1/packs/1", { headers: { Authorization: "Bearer " + token } });
    return response.json();
  });
  old.content.title = "Legacy stored book";
  delete old.content.practice;
  await page.evaluate((book) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("manara-study");
    open.onsuccess = () => {
      const database = open.result;
      const tx = database.transaction("packs", "readwrite");
      tx.objectStore("packs").add({ ...book, key: "3:1:1", owner: 3, course: 1, events: [] });
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onabort = () => { database.close(); reject(tx.error); };
    };
    open.onerror = () => reject(open.error);
  }), old);
  await page.goto("/#library");
  await page.reload();
  const installed = page.getByRole("region", { name: "الكتب المثبتة" });
  await expect(installed.getByRole("button", { name: "فتح الكتاب" })).toHaveCount(1);
  await installed.getByRole("button", { name: "فتح الكتاب" }).click();
  await expect(page.getByRole("heading", { name: "Legacy stored book", level: 2 })).toBeVisible();
  await page.getByRole("button", { name: "العودة إلى الكتب" }).click();

  await page.setViewportSize({ width: 820, height: 960 });
  await page.getByRole("button", { name: "English", exact: true }).click();
  const library = page.locator(".study-library");
  await expect(library).toHaveAttribute("dir", "ltr");
  await expect(library).toHaveAttribute("lang", "en");
  expect(await library.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  const downloads = page.getByRole("region", { name: "Available books" });
  await expect(downloads.getByText("Installed", { exact: true })).toHaveCount(1);
  await library.getByRole("searchbox").fill("does not exist");
  await expect(downloads.getByText("No books match your search.")).toBeVisible();
  await library.getByRole("searchbox").clear();
  const target = downloads.locator(".study-book").filter({
    has: page.getByRole("button", { name: "Download book", exact: true }),
  }).first();
  const title = await target.getByRole("heading").textContent();
  const entry = downloads.locator(".study-book").filter({ hasText: title! });
  const interceptor = /\/api\/courses\/1\/packs\/[23]$/;
  let attempts = 0;
  let release = () => {};
  const waitForCancel = new Promise<void>((resolve) => { release = resolve; });
  await page.route(interceptor, async (route) => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503, json: { message: "Unavailable" } });
    if (attempts === 2) return route.fulfill({ json: { id: 999, content: { title: "Wrong book" } } });
    if (attempts === 3) {
      await waitForCancel;
      return route.abort().catch(() => {});
    }
    return route.continue();
  });
  await entry.getByRole("button", { name: "Download book", exact: true }).click();
  await expect(entry.getByRole("alert")).toContainText("could not be downloaded");
  await entry.getByRole("button", { name: "Retry download" }).click();
  await expect(entry.getByRole("alert")).toContainText("content was invalid");
  await entry.getByRole("button", { name: "Retry download" }).click();
  await expect(entry.getByRole("progressbar")).toBeVisible();
  await expect.poll(() => attempts).toBe(3);
  await expect(entry.getByRole("button", { name: "Retry download" })).toHaveCount(0);
  await entry.getByRole("button", { name: "Cancel download" }).click();
  release();
  await expect(entry.getByText(/Download interrupted/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Installed books" }).locator(".study-book")).toHaveCount(1);
  await entry.getByRole("button", { name: "Retry download" }).click();
  await expect(entry.getByText("Installed", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Installed books" }).locator(".study-book")).toHaveCount(2);
  expect(attempts).toBe(4);
  await page.getByRole("button", { name: "Back to books" }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: test.info().outputPath("study-library-tablet-ltr.png") });

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("region", { name: "الكتب المثبتة" }).locator(".study-book")).toHaveCount(2);
  await context.setOffline(false);
});
