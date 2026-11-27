import {
  BarChart3, BookOpen, BookOpenCheck, ClipboardCheck, Files, GraduationCap,
  Layers, LayoutGrid, MessagesSquare, PanelTop, Sparkles,
} from "lucide-react";

export type GuideRole = "teacher" | "student";
export type GuideLanguage = "ar" | "en";
type Text = readonly [ar: string, en: string];
export const translated = (text: Text, language: GuideLanguage) => text[language === "ar" ? 0 : 1];

export type GuideStep = {
  id: string;
  view: string;
  target: string;
  group: keyof typeof groups;
  icon: typeof BookOpen;
  title: Text;
  description: Text;
};

export const groups = {
  start: ["المساق ولوحة التحكم", "Dashboard and courses"],
  learning: ["المواد وأدوات الدراسة", "Materials and study tools"],
  assessment: ["الاختبارات والتقييم", "Exams and assessment"],
} as const;

export const guideSteps: Record<GuideRole, GuideStep[]> = {
  teacher: [
    { id: "overview", view: "overview", target: "dashboard", group: "start", icon: LayoutGrid,
      title: ["لوحة المدرّس", "Teacher dashboard"],
      description: ["تابع أعداد المواد والحزم والاختبارات والأسئلة المعتمدة في المساق، وافتح أقسامه من مسارات العمل.",
        "See counts for materials, packs, exams and approved questions. Use the dashboard shortcuts to open each section."] },
    { id: "courses", view: "overview", target: "course-edit", group: "start", icon: Files,
      title: ["المساقات وإدارتها", "Courses and course management"],
      description: ["اختر أحد مساقاتك من قائمة المساق عند توفر أكثر من واحد. من «تعديل بيانات المساق» يمكنك تحديث الاسم والوصف.",
        "Use the course selector when you teach more than one course. Open Edit course details to update its title and description."] },
    { id: "upload", view: "materials", target: "material-upload", group: "learning", icon: BookOpen,
      title: ["رفع ملفات PDF وTXT", "Upload PDF and TXT materials"],
      description: ["أضف عنوانًا وموضوعًا، ثم ارفع ملف PDF أو TXT أو الصق النص. استخرج المقاطع وعاين النص قبل استخدامه.",
        "Add a title and topic, then upload a PDF or TXT file or paste text. Extract the passages and preview the result."] },
    { id: "generation", view: "materials", target: "material-list", group: "learning", icon: Sparkles,
      title: ["توليد الملخصات والمحتوى", "AI summaries and content generation"],
      description: ["افتح «معاينة النص» بجانب المادة ثم اختر «توليد المسودات». يمكن أن ينتج عن التوليد أيضًا حزمة دراسة تتضمن ملخصًا وبطاقات.",
        "Choose Preview text beside a material, then Generate drafts. Generation can also produce a study pack with a summary and flashcards."] },
    { id: "review", view: "review", target: "review-title", group: "assessment", icon: ClipboardCheck,
      title: ["توليد الأسئلة ومراجعتها", "Generate, review and approve questions"],
      description: ["ولّد المسودات من المادة، ثم افتح «مراجعة الأسئلة». تحقّق من الإجابة والاقتباس قبل التعديل أو الاعتماد أو الرفض.",
        "Generate drafts from a material, then open Question review. Check the answer and its source quote before editing, approving or rejecting."] },
    { id: "bank", view: "bank", target: "bank-title", group: "assessment", icon: Layers,
      title: ["بنك الأسئلة", "Question bank"],
      description: ["ابحث في نصوص الأسئلة المعتمدة وموضوعاتها. يعتمد إنشاء نسخ الاختبارات على هذا البنك.",
        "Search approved questions by their text or topic. Exam versions draw on this bank."] },
    { id: "exams", view: "exams", target: "exams-title", group: "assessment", icon: PanelTop,
      title: ["إنشاء الاختبارات وإدارتها", "Create and manage exams"],
      description: ["حدّد المدة والدرجة وتوزيع الأسئلة، ثم أنشئ النسخ وأدر عدّاد الاختبار من الصفحة نفسها.",
        "Set the duration, points and question distribution, then create versions and manage the timer from the same page."] },
    { id: "reports", view: "exams", target: "exam-reports", group: "assessment", icon: BarChart3,
      title: ["التقارير والتحليلات وإعدادات الاختبار", "Reports, analytics and exam settings"],
      description: ["يظهر تقرير توازن النسخ بعد الإنشاء. استخدم «مراجعة النتائج» بجانب الاختبار لمتابعة التسليم والدرجات. تُضبط مدة الاختبار وتوزيعه في نموذج الإنشاء، ويعرض قسم الشفافية سجلات التوليد والمراجعة.",
        "The version balance report appears after creation. Use Review results beside an exam to track submissions and scores. Set timing and distribution in the creation form. Transparency shows generation and review logs."] },
  ],
  student: [
    { id: "overview", view: "overview", target: "dashboard", group: "start", icon: LayoutGrid,
      title: ["لوحة الطالب", "Student dashboard"],
      description: ["ابدأ من نظرة عامة لرؤية مواد المساق وكتب الدراسة والاختبارات، ثم افتح الأقسام من مسارات العمل.",
        "Use Overview to see the course materials, study books and exams, then open any section from its shortcut."] },
    { id: "courses", view: "overview", target: "course-select", group: "start", icon: Files,
      title: ["المساقات المسجّل فيها", "Enrolled courses"],
      description: ["إذا كان لديك أكثر من مساق، استخدم قائمة المساق للتبديل بينها. عند وجود مساق واحد يظهر اسمه في أعلى نظرة عامة.",
        "Use the course selector to switch among your enrolled courses. If you have one course, its name appears at the top of Overview."] },
    { id: "materials", view: "materials", target: "material-list", group: "learning", icon: BookOpen,
      title: ["المواد التعليمية", "Learning materials"],
      description: ["اختر مادة لقراءة نصها. إذا أُتيح الملف الأصلي، يمكنك تنزيله من قائمة المواد بعد معاينة النص.",
        "Select a material to read its text. If the original file is available, you can download it after opening the text preview."] },
    { id: "summaries", view: "library", target: "pack-download", group: "learning", icon: Sparkles,
      title: ["الملخصات المولّدة بالذكاء الاصطناعي", "AI-generated summaries"],
      description: ["افتح مكتبة الدراسة ونزّل كتابًا منشورًا من المدرّس. افتح الكتاب لقراءة الملخص ومراجعة المصطلحات.",
        "Open the Study library and download a book published by your teacher. Open it to read the summary and review key terms."] },
    { id: "flashcards", view: "library", target: "pack-local", group: "learning", icon: Layers,
      title: ["بطاقات المراجعة وأدوات الدراسة", "Flashcards and study tools"],
      description: ["افتح كتابًا مثبتًا، واقلب بطاقات المراجعة وحل التدريبات الموجودة فيها.",
        "Open an installed book, flip through its flashcards and work through the available practice exercises."] },
    { id: "assistant", view: "chat", target: "course-chat", group: "learning", icon: MessagesSquare,
      title: ["المساعد التعليمي", "Educational AI assistant"],
      description: ["اسأل عن مادة المساق. تعرض الإجابة المقبولة اقتباسًا من ملفات المساق، ويخبرك المساعد عند غياب مصدر مناسب.",
        "Ask about this course. A supported answer includes a quote from its files, and the assistant tells you when the materials are insufficient."] },
    { id: "exams", view: "exams", target: "exams-title", group: "assessment", icon: PanelTop,
      title: ["الاختبارات والتقييمات", "Exams and assessments"],
      description: ["من «اختباراتي» افتح النسخة المخصصة لك عندما يتاح الاختبار. اتبع المؤقّت والتعليمات الظاهرة وأرسل إجاباتك.",
        "Open your assigned version in My exams when it becomes available. Follow the timer and on-screen instructions, then submit your answers."] },
    { id: "results", view: "exams", target: "exam-results", group: "assessment", icon: GraduationCap,
      title: ["النتائج والأداء", "Results and performance"],
      description: ["تظهر حالة النتيجة بعد تسليم الاختبار. تظهر الدرجة عند اعتماد المدرّس لها، وقد تبقى النتيجة قيد الاعتماد.",
        "After submission, the attempt shows the result status. Your score appears once the teacher releases it."] },
    { id: "offline", view: "library", target: "pack-local", group: "learning", icon: BookOpenCheck,
      title: ["مكتبة الدراسة دون اتصال", "Offline study library"],
      description: ["نزّل الكتب وأنت متصل، ثم افتحها من «الكتب المثبتة». تُزامَن أحداث المراجعة بعد عودة الاتصال.",
        "Download books while online, then open them from Installed books. Review activity syncs when you reconnect."] },
  ],
};
