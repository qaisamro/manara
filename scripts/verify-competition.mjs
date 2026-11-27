import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const origin = process.env.MANARA_BENCHMARK_ORIGIN ?? "http://127.0.0.1:5183";
const browser = await chromium.launch({executablePath:process.env.MANARA_TEST_CHROMIUM});
const checks = {};
try {
  const context = await browser.newContext({viewport:{width:390,height:844}, acceptDownloads:true});
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  await page.goto(origin);
  await page.locator(".landing-logo").waitFor();
  assert(await page.locator(".landing-logo").evaluate(img => img.complete && img.naturalWidth > 0));
  checks.landingLogo = true;
  await page.getByRole("button",{name:"تسجيل الدخول"}).click();
  await page.getByLabel("البريد الإلكتروني").fill("admin@manara.test");
  await page.getByLabel("كلمة المرور").fill("ManaraDemo2026!");
  await page.getByRole("button",{name:"دخول",exact:true}).click();
  await page.locator("aside").getByRole("button",{name:"الإعدادات"}).click();
  const enable = page.getByRole("button",{name:"تشغيل وضع المسابقة"});
  if (await page.getByRole("button",{name:"إيقاف وضع المسابقة"}).isVisible()) {
    await page.getByRole("button",{name:"إيقاف وضع المسابقة"}).click();
  }
  await enable.click();
  await page.getByText("محتوى محفوظ من تشغيل فعلي").waitFor();
  const competition = page.locator(".competition");
  await competition.getByLabel("اختر النسخة").selectOption("4");
  assert((await competition.locator("meter").count()) === 4);
  await competition.getByText("تجربة مطابقة الاقتباس بالمصدر المحفوظ").click();
  await competition.getByText(/مرفوض، الاقتباس/).waitFor();
  const downloadPromise = page.waitForEvent("download");
  await competition.getByRole("link",{name:"تنزيل مادة دورة الماء"}).click();
  assert.equal((await downloadPromise).suggestedFilename(),"competition-material.txt");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  checks.competition = true;
  checks.mobileWidth = 390;
  await page.screenshot({path:".tools/phase3-competition-390.png",fullPage:true});
  const popupPromise = context.waitForEvent("page");
  await competition.getByRole("link",{name:"دخول الطالب التجريبي"}).click();
  const popup = await popupPromise;
  assert.equal(await popup.getByLabel("البريد الإلكتروني").inputValue(),"student1@manara.test");
  assert(await competition.getByRole("button",{name:"إيقاف وضع المسابقة"}).isVisible());
  checks.isolatedStudentLogin = true;
  await competition.getByRole("button",{name:"إيقاف وضع المسابقة"}).click();
  await enable.waitFor();
} finally {
  await browser.close();
  await writeFile(".tools/phase3-competition-results.json",JSON.stringify(checks,null,2));
}
console.log(checks);
