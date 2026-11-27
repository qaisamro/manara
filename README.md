# منارة | MANARA

منصة تعليمية عربية لإدارة المساقات والمواد، ومراجعة الأسئلة وتوزيع الاختبارات، والدراسة بمساعدة الذكاء الاصطناعي. الواجهة React وTypeScript، والخادم Laravel.

## التشغيل المحلي

المتطلبات هي PHP 8.3 أو أحدث مع PDO SQLite، وComposer، وNode.js 22.12 أو أحدث. تحتاج معالجة PDF إلى Poppler، ويحتاج OCR إلى Tesseract مع حزمتَي العربية والإنجليزية.

من جذر المشروع في PowerShell:

```powershell
npm ci
Set-Location backend
composer install
if (!(Test-Path .env)) { Copy-Item .env.example .env }
if (!(Test-Path database/database.sqlite)) { New-Item database/database.sqlite -ItemType File }
php artisan key:generate
php artisan migrate --seed
php -S 127.0.0.1:8000 -t public public/index.php
```

وفي نافذة ثانية من جذر المشروع:

```powershell
npm run dev
```

افتح [الواجهة المحلية](http://127.0.0.1:5173). لتجربة التخزين دون اتصال، استخدم `npm run build` ثم `npm run preview` بدل خادم التطوير.

## حسابات التجربة المحلية

ينشئ أمر `php artisan migrate --seed` الحسابات التالية عند تهيئة قاعدة جديدة. اختر الدور المطابق عند تسجيل الدخول.

| الدور | اسم المستخدم | كلمة مرور التجربة |
| --- | --- | --- |
| مدير النظام | `admin@manara.test` | `ManaraDemo2026!` |
| المدرّس | `teacher@manara.test` | `ManaraDemo2026!` |
| الطالب 1 | `student1@manara.test` | `ManaraDemo2026!` |
| الطالب 2 | `student2@manara.test` | `ManaraDemo2026!` |
| الطالب 3 | `student3@manara.test` | `ManaraDemo2026!` |
| الطالب 4 | `student4@manara.test` | `ManaraDemo2026!` |
| الطالب 5 | `student5@manara.test` | `ManaraDemo2026!` |

هذه الحسابات مخصصة لقاعدة التجربة المحلية فقط.

## إعداد الذكاء الاصطناعي

اضبط `MANARA_AI_PROVIDER=openrouter` و`OPENROUTER_API_KEY` و`OPENROUTER_MODEL` في `backend/.env`. يوضح [قالب البيئة](backend/.env.example) إعدادات المهلة وحدّ الإخراج. يبقى استرجاع النص من المواد المحفوظة متاحًا عند تعذّر التوليد السحابي.

## الاختبارات والتوثيق

- `npm test` و`npm run build` من الجذر.
- `php vendor/bin/phpunit` من مجلد `backend`.
- اختبارات المتصفح عبر `npm run e2e` على قاعدة SQLite تجريبية مستقلة.
- [التثبيت](INSTALLATION.md) · [دليل العرض](DEMO_GUIDE.md) · [المعمارية](ARCHITECTURE.md) · [واجهات API](API_DOCUMENTATION.md) · [قاعدة البيانات](DATABASE_SCHEMA.md) · [تقرير الاختبارات](TEST_REPORT.md)

## كتالوج المساقات على الإنتاج

يحتوي [الكتالوج العام](backend/database/demo/production-course-catalog.json) على أسماء المساقات الحالية وعدد موادها المنشورة. لاستيراد أسماء المساقات إلى قاعدة التجربة وربطها بحسابات العرض، شغّل من مجلد `backend` بعد التهيئة الأساسية:

```powershell
php artisan db:seed --class=PublicCourseCatalogSeeder
```

يمثل عدد المواد في الكتالوج ما كان منشورًا على الإنتاج وقت التصدير. يهيّئ المستورد المساقات وتسجيلات التجربة، ويمكن رفع ملفات تعليمية مصرّح بنشرها من واجهة المدرّس.
