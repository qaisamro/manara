# واجهات API

جميع المسارات تحت /api. أرسل Accept: application/json ورمز Authorization: Bearer بعد تسجيل الدخول. أخطاء التحقق 422، ومنع الصلاحية 403، والعنصر غير المتاح 404.

| الطريقة | المسار | المدخلات |
|---|---|---|
| POST | /login | email, password, role (`admin` / `teacher` / `student`) |
| GET | /me | الحساب ومساقاته |
| POST | /logout | إبطال الرمز الحالي |
| GET | /courses/{course} | بيانات المساق حسب الدور |
| POST | /courses/{course}/materials | multipart: title, topic, text أو file |
| PATCH | /courses/{course}/materials/{id} | pages |
| POST | /courses/{course}/materials/{id}/generate | offset اختياري، توليد من أربعة مقاطع بدءًا من الموضع المحدد |
| PATCH | /courses/{course}/questions/{id} | status, text, answer, topic, level, reason |
| POST | /courses/{course}/chat | query (حتى 600 حرف)، attempt، level، cloud_consent، learning_mode، hint_step، tutor_concept، thread، offline_practice؛ البث /chat/stream يضيف client_id وrun_id |
| POST | /courses/{course}/exams | title, minutes, seconds_per_question (1–300), points, students, counts[topic][level] |
| GET | /courses/{course}/exams/{id}/analytics | التوزيع والمقارنات |
| POST | /courses/{course}/versions/{id}/attempt | بدء أو قراءة، question_id وanswer للحفظ، submit للتسليم؛ المخرجات تشمل seconds_per_question |
| GET | /courses/{course}/exams/{id}/results | محاولات مسلّمة وأسئلة مفتوحة |
| PATCH | /courses/{course}/results/{id} | grades[question_id] |
| GET/PATCH | /courses/{course}/packs/{id} | قراءة الحزمة أو اعتمادها |
| POST | /courses/{course}/packs/{id}/progress | events، مصفوفة UUID |
| GET/PATCH | /admin/settings | provider, order, models, keys, limits, free_accounts, ollama_enabled, ollama_url, embeddings_provider, embeddings_model |
| GET/POST | /admin/users | name, email, password, role للإنشاء |
| POST | /admin/courses | title, description, teacher_id, students |


| الطريقة | المسار | المدخلات |
|---|---|---|
| PATCH | /courses/{course} | title, description |
| GET | /courses/{course}/materials/{id} | صفحات المادة |
| POST | /courses/{course}/questions/review | ids, status, reason |
| GET | /courses/{course}/chat | آخر 30 رسالة للحساب |
| POST | /courses/{course}/results/{id}/follow-up | question_id |
| PATCH | /admin/users/{id} | name, email, password اختياري |

يمكن لطلب حفظ المحاولة استقبال answers على هيئة خريطة من معرف السؤال إلى الإجابة. تعني null مسح الإجابة الحالية.

`seconds_per_question` يحدّده المدرّس عند إنشاء الاختبار، ويلزم الطالب بالانتقال للسؤال التالي تلقائيًا بعد انقضائه. عند إرسال `submit: true` يُسلَّم الاختبار فورًا حتى لو لم تنتهِ المدة الكلية. واجهة الطالب تغلق شاشة الاختبار عند مغادرة التبويب أو تبديل التطبيق أو محاولة التنقل، وتُرسل تسليمًا تلقائيًا مع رسالة: تم خروجك من الامتحان وتم تسليم امتحانك.


| الطريقة | المسار | المدخلات أو المخرجات |
|---|---|---|
| POST | /courses/{course}/materials/{id}/generation | offset وcloud_consent اختياريان، معرّف مهمة و202 |
| GET/DELETE | /courses/{course}/materials/{id}/generation/{run} | حالة المهمة والتقدم أو طلب الإلغاء |
| GET | /admin/ai/catalog?provider=... | قائمة النماذج المتاحة؛ provider من groq أو gemini أو openrouter أو ollama |
| POST | /admin/ai/probe | provider من groq أو gemini أو openrouter أو ollama، اختبار توليد موسوم |
| POST | /admin/ai/embeddings | اختبار مزوّد التضمينات المضبوط: none أو ollama أو gemini؛ يُرجع provider وmodel وdimensions |
| DELETE | /admin/ai/cache | إبطال الردود المخبأة ومسح متجهات chunk_embeddings |
| GET/PATCH | /admin/settings | القراءة تُرجع providers وorder وmetrics وerrors وembeddings وollama_enabled وollama_url؛ الكتابة تقبل الحقول أدناه |

حقول PATCH على `/admin/settings`: `provider` (`demo` أو أحد المزودين الأربعة)، `order` (حتى أربعة مزودين)، `models` (`gemini`, `groq`, `openrouter`, `ollama`)، `limits` (لكل مزود)، `keys` (`gemini`, `groq`, `openrouter` فقط، وتُحفظ مشفّرة)، `free_accounts` (`gemini`, `groq`)، `ollama_enabled`، `ollama_url`، `embeddings_provider` (`none|ollama|gemini`)، و`embeddings_model`. الافتراضي `none`، أي أن البحث النصي يعمل دون تضمينات. مزوّد Ollama محلي ولا يحتاج `cloud_consent`، بخلاف المزودين السحابيين.

يبيّن الرد من المساعد `mode` و`provider` و`model` عند توفرهما، وكل مصدر يحمل `filename` و`page` و`section` و`quote` عند وجودها فعليًا. يكتشف الخادم لغة السؤال ولهجته ومستوى التفصيل، ويستخدم حتى خمس رسائل سابقة من الخيط نفسه للسياق. تُحجب الرسائل التفاعلية أثناء محاولة الطالب النشطة في المساق.
