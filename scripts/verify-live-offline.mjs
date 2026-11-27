import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.MANARA_BENCHMARK_ORIGIN ?? "http://127.0.0.1:5175";
const input = new URL("../.tools/" + (process.env.MANARA_OFFLINE_INPUT ?? "live-ai-results.json"), import.meta.url);
const output = new URL("../.tools/" + (process.env.MANARA_OFFLINE_OUTPUT ?? "live-offline-results.json"), import.meta.url);
const selected = process.env.MANARA_OFFLINE_SUBJECT;
const candidates = JSON.parse(await readFile(input, "utf8")).filter(
  (row) => row.complete && (!selected || row.subject === selected),
);
if (!candidates.length) throw new Error("No completed live generations with published packs.");
const browser = await chromium.launch({ executablePath: process.env.MANARA_TEST_CHROMIUM });
const results = selected
  ? JSON.parse(await readFile(output, "utf8").catch(() => "[]")).filter(row => row.subject !== selected)
  : [];
try {
  for (const candidate of candidates) {
    const result = { subject: candidate.subject, model: candidate.model };
    results.push(result);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(18000);
    try {
      await page.goto(origin);
      await page.getByRole("button", { name: "تسجيل الدخول" }).click();
      await page.getByLabel("البريد الإلكتروني").fill("student1@manara.test");
      await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
      await page.getByRole("button", { name: "دخول", exact: true }).click();
      await page.locator("aside").getByRole("button", { name: "مكتبة الدراسة" }).click();
      const row = page.locator(".card.row").filter({ has: page.getByText(candidate.subject, { exact: true }) });
      await row.getByRole("button", { name: "تنزيل الحزمة" }).click();
      await page.getByText("بطاقات المراجعة").waitFor();
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      await context.setOffline(true);
      await page.reload();
      await page.getByRole("button", { name: "فتح الحزمة" }).click();
      await page.getByText("بطاقات المراجعة").waitFor();
      const apiPaths = await page.evaluate(async () => {
        const keys = await caches.keys();
        return (await Promise.all(keys.map(async key => (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)))).flat().filter(path => path.startsWith("/api/"));
      });
      if (apiPaths.length) throw new Error("Authenticated API response was found in CacheStorage.");
      const canPractice = await page.locator("fieldset").count() > 0;
      if (canPractice) {
        await page.locator("fieldset").first().getByRole("button").first().click();
        await page.getByText(/صحيح\.|راجع الإجابة\./).waitFor();
        await page.getByText(/بانتظار المزامنة: 1/).waitFor();
        await context.setOffline(false);
        await page.getByText(/بانتظار المزامنة: 0/).waitFor();
      }
      result.offline = true;
      result.practiceAndSync = canPractice;
      if (!canPractice) throw new Error("No practice was available in the downloaded pack.");
    } catch (error) {
      result.error = error.message;
      process.exitCode = 1;
    } finally {
      await context.close();
      await writeFile(output, JSON.stringify(results, null, 2));
      console.log(JSON.stringify(result));
    }
  }
} finally {
  await browser.close();
}

