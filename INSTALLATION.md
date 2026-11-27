# التثبيت المحلي

يتطلب PHP 8.3 أو أحدث مع PDO SQLite وmbstring وfileinfo، وComposer، وNode.js 22.12 أو أحدث. ثبّت Poppler وأضف pdftotext وpdftoppm إلى PATH. للـ OCR ثبّت Tesseract وحزمتي ara وeng وتحقق منهما عبر tesseract --list-langs.

```powershell
npm.cmd ci
cd backend
composer install
Copy-Item .env.example .env
if (!(Test-Path database/database.sqlite)) { New-Item database/database.sqlite -ItemType File }
php artisan key:generate
php artisan migrate --seed
php -d opcache.enable=0 -S 127.0.0.1:8000 -t public public/index.php
```

في نافذة ثانية من جذر المشروع:

```powershell
npm.cmd run build
npm.cmd run preview
```

افتح [منارة](http://127.0.0.1:5173). يعمل التخزين دون اتصال من نسخة البناء. استخدم npm.cmd run dev لتطوير الواجهة.

## مزودو التوليد

الوضع الافتراضي يستخدم Ollama للتوليد المحلي، بينما البحث الدلالي معطّل افتراضيًا ويبقى البحث النصي متاحًا. لتوليد جديد محليًا شغّل ollama pull qwen3:1.7b ثم ollama serve عند الحاجة. لتفعيل البحث متعدد اللغات محليًا شغّل ollama pull bge-m3 (أو multilingual-e5-large)، ثم اختر «Ollama محلي» من قسم «البحث الدلالي متعدد اللغات» في «إدارة الذكاء الاصطناعي» واضغط «حفظ واختبار التضمينات». يمكن اختيار المزود الأساسي وترتيب البدائل من الشاشة نفسها. يستعيد وضع العرض مثال SELECT المخزّن من مادة مطابقة. تُضبط خيارات الحسابات المجانية في backend/.env.

## الاختبارات

شغّل php vendor/bin/phpunit داخل backend، وnpm.cmd test من الجذر. بعد بناء الواجهة وترحيل قاعدة بيانات عرض مستقلة، شغّل npx.cmd playwright install chromium ثم npm.cmd run e2e. تضيف اختبارات المتصفح مواد وأسئلة إلى قاعدة العرض المحددة.


لتسليم المحاولات المنتهية من الخادم دون فتح الصفحة شغّل php artisan schedule:work من backend في نافذة مستقلة. يستخدم الاختبار الشامل المنفذين 8001 و5174. عيّن DB_DATABASE إلى مسار SQLite تجريبي مستقل، أنشئ الملف، ثم شغّل الترحيلات والتهيئة قبل npm.cmd run e2e.


في مساحة العمل الحالية استُخرجت أداتا PDF وOCR في .tools. إذا لم تُضفهما إلى PATH مسبقًا، نفّذ الأسطر التالية من جذر المشروع ثم انتقل إلى backend وشغّل خادم PHP في النافذة نفسها.

~~~powershell
$poppler = (Get-ChildItem .tools/poppler -Recurse -Filter pdftotext.exe | Select-Object -First 1).DirectoryName
$env:Path = "$poppler;$(Resolve-Path .tools/tesseract);$env:Path"
~~~


## تشغيل المرحلة الثانية بأمر واحد

من الجذر شغّل setup.bat لأول إعداد أو لتحديث الاعتماديات والبناء. تشغّل start.bat خادم Laravel وعامل طابور SQLite والمجدول والواجهة، وتبدأ Ollama المحمول إن وُجد داخل .tools/ollama أو كان في PATH. يحفظ التشغيل قاعدة البيانات ويطبق الترحيلات المعلّقة. للاختبار الآلي استخدم -NoBrowser. يمكن ضبط المنافذ مثل start.bat -ApiPort 8002 -WebPort 5175 وإيقاف المجموعة عبر stop.bat -WebPort 5175.

توجد نسخة Ollama محمولة في مساحة العمل الحاضرة. في جهاز جديد نزّل Ollama من موقعه الرسمي، ثم نفّذ ollama pull qwen3:1.7b أو ollama pull qwen3:4b. يُستعمل loopback فقط وتُعطّل خدمة النماذج السحابية في Ollama عند التشغيل المُدار.

شغّل start-demo.bat للاستجابة المخزنة، وbackup.bat لنسخ البيانات والشيفرة دون .env، واحتفظ بمفتاح APP_KEY بأمان لاستعادة مفاتيح API المشفرة. لإعداد OpenRouter أو Groq أو Gemini، اختر المزود من «إدارة الذكاء الاصطناعي»، وأدخل مفتاحه، ثم اضغط «حفظ واختبار». أكّد الخطة المجانية عند استخدام Gemini أو Groq. يمكنك إبقاء إعدادات البيئة الحالية للاستخدام على الخادم.

على الاستضافة المشتركة قد لا تتوفر خدمة Ollama أو Poppler أو Tesseract أو cron. في هذه الحالة يعمل الاسترجاع النصي والردود الاستخراجية دونها، بينما تحتاج التوليدات المحلية والتضمينات المحلية إلى خادم مضيف يوفّر Ollama. يمكن استخدام تضمينات Gemini إن وُجد مفتاح مفعّل، أو إبقاء الخيار «معطّل» لعدم إرسال أي بيانات إلى خارج المضيف.
