import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Clock3, Download, File, FileText, FileUp,
  FolderOpen, Grid2X2, List, Pencil, Search, Sparkles, Trash2, UploadCloud, Users, X } from "lucide-react";
import { api, uploadForm } from "./data";
import { CourseGenerationPanel, GenerationPanel } from "./generation";
import "./materials.css";

type Language = "ar" | "en";
type Run = (work: () => Promise<void>) => void;
type Material = {
  id: number;
  title: string;
  topic: string;
  description: string | null;
  published: boolean;
  original_name: string | null;
  attachment: string | null;
  size: number | null;
  created_at: string;
  updated_at: string;
  packs: { id: number; published: boolean }[];
};
type Course = { id: number; title: string; description: string; teacher: string; student_count?: number; materials: Material[] };
type Selection = { course: number; material: number };
type Details = { pages: string[]; attachment: string | null };
type Format = "pdf" | "txt" | "presentation" | "text";
type Editor = { kind: "upload" | "edit" | "delete"; course?: Course; material?: Material };

const copy = {
  teacherTitle: ["المواد التعليمية", "Learning materials"], studentTitle: ["موادي التعليمية", "My learning materials"],
  teacherIntro: ["نظّم مصادر كل مساق وانشرها للطلاب من مكان واحد.", "Organize course resources and publish them to students from one place."],
  studentIntro: ["افتح مواد مساقاتك أو تابع من حيث توقفت.", "Browse your course materials or pick up where you left off."],
  add: ["إضافة مادة تعليمية", "Add learning material"], courses: ["المساقات", "Courses"],
  search: ["ابحث بالعنوان أو الوصف أو الموضوع", "Search by title, description or topic"],
  searchResults: ["نتائج البحث", "Search results"], recent: ["أضيفت حديثًا", "Recently added"],
  viewed: ["تابع الدراسة", "Continue studying"], count: ["المواد", "Materials"], learners: ["الطلاب", "Students"],
  openCourse: ["عرض المواد", "View materials"], teacher: ["المدرّس", "Teacher"], activity: ["آخر تحديث", "Latest update"],
  all: ["كل الأنواع", "All types"], txt: ["TXT", "TXT"], pdf: ["PDF", "PDF"], presentation: ["عرض تقديمي", "Presentation"],
  text: ["نص", "Text"], newest: ["الأحدث أولًا", "Newest first"], oldest: ["الأقدم أولًا", "Oldest first"], name: ["حسب الاسم", "By name"],
  sort: ["ترتيب المواد", "Sort materials"], grid: ["عرض شبكي", "Grid view"], list: ["عرض قائمة", "List view"],
  empty: ["لا توجد مواد هنا بعد", "No materials here yet"], noResults: ["لا توجد مواد مطابقة", "No matching materials"],
  emptyTeacher: ["أضف ملفًا أو نصًا للبدء.", "Add a file or paste text to get started."],
  emptyStudent: ["ستظهر المواد بعد نشرها في المساق.", "Materials will appear here after they are published."],
  noCourses: ["لا توجد مساقات متاحة.", "No courses are available."], retry: ["إعادة المحاولة", "Try again"],
  preview: ["معاينة النص", "Preview text"], download: ["تنزيل الملف الأصلي", "Download original"],
  edit: ["تعديل المادة", "Edit material"], delete: ["حذف المادة", "Delete material"],
  draft: ["مسودة", "Draft"], published: ["منشورة", "Published"], back: ["رجوع إلى المواد", "Back to materials"],
  close: ["إغلاق", "Close"], cancel: ["إلغاء", "Cancel"], save: ["حفظ التعديلات", "Save changes"],
  upload: ["استخراج المقاطع", "Extract passages"], uploading: ["جارٍ رفع الملف", "Uploading file"],
  processing: ["جارٍ استخراج المقاطع وحفظ المادة…", "Extracting passages and saving the material…"],
  removeFile: ["إزالة الملف", "Remove file"],
  uploadError: ["تعذّر الاتصال بالخادم أو حفظ المادة.", "Could not connect or save the material."],
  title: ["العنوان", "Title"], topic: ["الموضوع", "Topic"], description: ["الوصف", "Description"],
  course: ["المساق", "Course"], publish: ["نشر المادة للطلاب", "Publish material to students"],
  file: ["ملف PDF أو TXT", "PDF or TXT file"], drop: ["اسحب الملف إلى هنا أو اضغط لاختياره", "Drop a file here or choose one"],
  limits: ["حتى 50 ميغابايت · PDF حتى 30 صفحة", "Up to 50 MB · PDF up to 30 pages"],
  invalidFile: ["اختر ملف PDF أو TXT صالحًا بحجم لا يتجاوز 50 ميغابايت.", "Choose a valid PDF or TXT file under 50 MB."],
  requiredContent: ["أرفق ملفًا أو أدخل نص المادة.", "Attach a file or paste the material text."],
  textAlternative: ["أو أدخل النص", "Or paste text"], deleteWarning: ["ستُزال المادة من مكتبة المساق ولن يتمكن الطلاب من فتحها أو تنزيلها. تبقى مراجع الاختبارات السابقة محفوظة.",
    "The material will be removed from the course library. Students will lose access to view or download it. Existing exam references will be retained."],
  sectionText: ["معاينة النص المستخرج", "Extracted text preview"], page: ["صفحة", "Page"], saveText: ["حفظ النص", "Save text"],
  pdfPreview: ["معاينة PDF", "PDF preview"], loading: ["جارٍ تحميل المواد…", "Loading materials…"],
  pdfUnavailable: ["تعذّر عرض الملف هنا. يمكنك تنزيله أو قراءة النص المستخرج.", "Preview unavailable. Download the file or read the extracted text."],
  generation: ["أدوات التوليد بالذكاء الاصطناعي", "AI generation tools"], startingChunk: ["بدء التوليد من المقطع", "Start generation at passage"],
  studentBooks: ["كتب الدراسة", "Study books"], packs: ["حزم الدراسة", "Study packs"], openPack: ["فتح الملخص والبطاقات", "Open summary and flashcards"],
  publishPack: ["نشر حزمة الدراسة", "Publish study pack"], saved: ["تم حفظ المادة.", "Material saved."],
  uploaded: ["تم استخراج النص وحفظ المقاطع.", "Text extracted and passages saved."], deleted: ["تم حذف المادة من المكتبة.", "Material removed from the library."],
  publishedPack: ["نُشرت حزمة الدراسة.", "Study pack published."], availability: ["حالة النشر", "Visibility"],
  size: ["الحجم", "Size"], date: ["تاريخ الإضافة", "Added"], language: ["لغة المواد التعليمية", "Learning materials language"],
} as const;
type CopyKey = keyof typeof copy;
type Translate = (key: CopyKey) => string;
const formats: Format[] = ["pdf", "txt", "presentation", "text"];
const fileLimit = 50 * 1024 * 1024;

function formatOf(material: Material): Format {
  const ext = material.original_name?.split(".").at(-1)?.toLowerCase();
  if (ext === "pdf" || ext === "txt") return ext;
  return ext === "ppt" || ext === "pptx" ? "presentation" : "text";
}

function materialPath(course: number, material?: number) {
  return `/courses/${course}/materials${material === undefined ? "" : `/${material}`}`;
}

function loadViews(owner: number): Selection[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`manara-material-views:${owner}`) || "[]");
    return Array.isArray(value) ? value.filter((item) => Number.isInteger(item?.course) && Number.isInteger(item?.material)) : [];
  } catch {
    return [];
  }
}

function useAttachmentPreview(path: string | null) {
  const [preview, setPreview] = useState<{ path: string; url?: string; error?: true }>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    let url: string | undefined;
    api<Blob>(path, "GET", undefined, false, "blob")
      .then((blob) => {
        if (!active) return;
        if (blob.type !== "application/pdf") throw new Error("Invalid PDF response");
        url = URL.createObjectURL(blob);
        setPreview({ path, url });
      })
      .catch(() => { if (active) setPreview({ path, error: true }); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return preview?.path === path ? preview : undefined;
}

function MaterialEditor({ editor, courses, t, close, submit }: {
  editor: Editor; courses: Course[]; t: Translate; close: () => void;
  submit: (course: number, form: FormData, progress: (value: number) => void) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [course, setCourse] = useState(editor.course?.id ?? courses[0]?.id ?? 0);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [preview, setPreview] = useState("");
  const [localPdf, setLocalPdf] = useState("");
  const [pending, setPending] = useState(false);
  const isUpload = editor.kind === "upload";
  const isDelete = editor.kind === "delete";
  const material = editor.material;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (!file) return;
    if (/\.pdf$/i.test(file.name)) {
      const url = URL.createObjectURL(file.slice(0, file.size, "application/pdf"));
      setLocalPdf(url);
      return () => URL.revokeObjectURL(url);
    }
    let active = true;
    file.slice(0, 4096).text().then((text) => { if (active) setPreview(text); }).catch(() => {});
    return () => { active = false; };
  }, [file]);

  const select = (candidate?: File) => {
    setPreview("");
    setLocalPdf("");
    if (!candidate || !/\.(pdf|txt)$/i.test(candidate.name) || candidate.size < 1 || candidate.size > fileLimit) {
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setError(candidate ? t("invalidFile") : "");
      return;
    }
    setError("");
    setFile(candidate);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    if (isUpload && !file && !String(form.get("text") || "").trim()) {
      setError(t("requiredContent"));
      return;
    }
    if (file) form.set("file", file);
    form.set("published", form.has("visible") ? "1" : "0");
    form.delete("visible");
    setError("");
    setPending(true);
    setProgress(isUpload ? 0 : null);
    try {
      await submit(course, form, setProgress);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : t("uploadError"));
    } finally {
      setPending(false);
      setProgress(null);
    }
  };

  return <dialog className="materials-dialog" ref={dialog} aria-labelledby="material-editor-title"
    onCancel={(event) => { event.preventDefault(); if (!pending) close(); }}>
    <form onSubmit={handleSubmit}>
      <div className="materials-dialog-header"><h2 id="material-editor-title">{t(isUpload ? "add" : isDelete ? "delete" : "edit")}</h2>
        <button type="button" className="materials-icon-button" aria-label={t("close")} disabled={pending} onClick={close}><X size={20} /></button></div>
      {isDelete ? <><strong>{material?.title}</strong><p>{t("deleteWarning")}</p></> : <>
        {isUpload && <label>{t("course")}<select required value={course} disabled={pending} onChange={(event) => setCourse(Number(event.target.value))}>
          {courses.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>}
        <div className="materials-editor-fields">
          <label>{t("title")}<input name="title" required maxLength={150} defaultValue={material?.title} disabled={pending} /></label>
          <label>{t("topic")}<input name="topic" required maxLength={80} defaultValue={material?.topic} disabled={pending} /></label>
        </div>
        <label>{t("description")}<textarea name="description" maxLength={2000} rows={2} defaultValue={material?.description ?? ""} disabled={pending} /></label>
        {isUpload && <>
          <label className={"materials-drop" + (dragging ? " dragging" : "")}
            onDragOver={(event) => { event.preventDefault(); if (!pending) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              if (!pending) select(event.dataTransfer.files[0]);
            }}>
            <UploadCloud size={27} aria-hidden="true" />
            <strong>{file?.name || t("drop")}</strong><small>{t("limits")}</small>
            <input aria-label={t("file")} ref={fileInput} type="file" accept=".pdf,.txt" disabled={pending}
              onChange={(event) => select(event.target.files?.[0])} />
          </label>
          {file && <button type="button" className="materials-secondary" disabled={pending} onClick={() => select()}>{t("removeFile")}</button>}
          {file && localPdf && <details className="materials-local-pdf"><summary>{t("pdfPreview")}</summary>
            <iframe src={localPdf} title={t("pdfPreview")} referrerPolicy="no-referrer" />
          </details>}
          {file && preview && <pre className="materials-upload-preview" dir="auto">{preview}</pre>}
          {!file && <label>{t("textAlternative")}<textarea name="text" rows={3} maxLength={150000} disabled={pending} /></label>}
        </>}
        <label className="materials-check"><input name="visible" type="checkbox" defaultChecked={material?.published ?? true} disabled={pending} />{t("publish")}</label>
      </>}
      {progress !== null && <div role="status" className="materials-progress">
        <progress value={progress} max={100} aria-label={t("uploading")} />
        <span>{progress === 100 ? t("processing") : `${t("uploading")} · ${progress}%`}</span>
      </div>}
      {error && <p role="alert" className="materials-error">{error}</p>}
      <div className="materials-actions materials-dialog-footer">
        <button type="button" className="materials-secondary" disabled={pending} onClick={close}>{t("cancel")}</button>
        <button className={isDelete ? "materials-danger" : "materials-primary"} disabled={pending}>{t(isUpload ? "upload" : isDelete ? "delete" : "save")}</button>
      </div>
    </form>
  </dialog>;
}

function MaterialCard({ material, course, staff, t, language, open, download, edit }: {
  material: Material; course: Course; staff: boolean; t: Translate; language: Language;
  open: () => void; download: () => void; edit: (kind: "edit" | "delete") => void;
}) {
  const type = formatOf(material);
  const formatDate = (value: string) => dateLabel(value, language);
  return <article className="materials-card">
    <div className="materials-card-top">
      <span className={`materials-type ${type}`}><FileText size={19} aria-hidden="true" />{t(type)}</span>
      {staff && <span className={`materials-visibility ${material.published ? "published" : "draft"}`}>
        {t(material.published ? "published" : "draft")}
      </span>}
    </div>
    <span className="materials-topic" dir="auto">{material.topic}</span>
    <h3 dir="auto">{material.title}</h3>
    {material.description && <p dir="auto">{material.description}</p>}
    <div className="materials-card-meta">
      <span dir="auto" title={t("course")}>{course.title}</span>
      {course.teacher && !staff && <span dir="auto" title={t("teacher")}>{course.teacher}</span>}
      {material.created_at && <span title={t("date")}><Clock3 size={14} />{formatDate(material.created_at)}</span>}
      {material.size !== null && <span title={t("size")}>{sizeLabel(material.size, language)}</span>}
    </div>
    <div className="materials-actions materials-card-actions">
      <button className="materials-secondary" data-guide-target="material-list" onClick={open}><BookOpen size={16} />{t("preview")}</button>
      {material.attachment && <button className="materials-icon-button" aria-label={t("download")} title={t("download")} onClick={download}><Download size={18} /></button>}
      {staff && <>
        <button className="materials-icon-button" aria-label={t("edit")} title={t("edit")} onClick={() => edit("edit")}><Pencil size={17} /></button>
        <button className="materials-icon-button materials-remove" aria-label={t("delete")} title={t("delete")} onClick={() => edit("delete")}><Trash2 size={17} /></button>
      </>}
    </div>
  </article>;
}

function dateLabel(value: string, language: Language) {
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(date);
}

function sizeLabel(bytes: number, language: Language) {
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  return bytes >= 1024 * 1024
    ? `${format.format(bytes / (1024 * 1024))} ${language === "ar" ? "م.ب" : "MB"}`
    : `${format.format(bytes / 1024)} ${language === "ar" ? "ك.ب" : "KB"}`;
}

function MaterialDetails({ material, course, details, staff, t, language, run, refresh, note, download, go, openEditor }: {
  material: Material; course: Course; details: Details; staff: boolean; t: Translate; language: Language; run: Run;
  refresh: () => Promise<void>; note: (message: string) => void; download: () => void;
  go: (view: string) => void; openEditor: (kind: "edit" | "delete") => void;
}) {
  const [pages, setPages] = useState(details.pages);
  const [editText, setEditText] = useState(false);
  const [firstChunk, setFirstChunk] = useState(1);
  const path = materialPath(course.id, material.id);
  const pdfPath = details.attachment && formatOf(material) === "pdf" ? path + "/download?inline=1" : null;
  const preview = useAttachmentPreview(pdfPath);
  return <>
    <header className="materials-detail-hero">
      <span className={`materials-type ${formatOf(material)}`}><FileText size={20} />{t(formatOf(material))}</span>
      <h2 dir="auto">{material.title}</h2>
      {material.description && <p dir="auto">{material.description}</p>}
      <div className="materials-actions">
        {details.attachment && <button className="materials-primary" onClick={download}><Download size={17} />{t("download")}</button>}
        {staff && <>
          <button className="materials-secondary" onClick={() => openEditor("edit")}><Pencil size={17} />{t("edit")}</button>
          <button className="materials-secondary materials-remove" onClick={() => openEditor("delete")}><Trash2 size={17} />{t("delete")}</button>
        </>}
      </div>
    </header>
    <div className="materials-detail-grid">
      <section className="materials-detail-main">
        {pdfPath && <section className="materials-panel">
          <h3>{t("pdfPreview")}</h3>
          {preview?.url ? <iframe src={preview.url} title={t("pdfPreview")} referrerPolicy="no-referrer" />
            : <p role="status">{t(preview?.error ? "pdfUnavailable" : "loading")}</p>}
        </section>}
        <section className="materials-panel">
          <div className="materials-section-heading"><h3>{t("sectionText")}</h3>
            {staff && !editText && <button className="materials-secondary" onClick={() => setEditText(true)}><Pencil size={17} />{t("edit")}</button>}</div>
          {pages.map((text, index) => editText ? <label key={index}>{t("page")} {index + 1}
            <textarea rows={4} value={text} onChange={(event) => setPages((old) => old.map((value, i) => i === index ? event.target.value : value))} />
          </label> : <article className="materials-page" key={index}><small>{t("page")} {index + 1}</small><p dir="auto">{text}</p></article>)}
          {editText && <div className="materials-actions">
            <button className="materials-primary" onClick={() => run(async () => {
              await api(path, "PATCH", { pages });
              setEditText(false);
              await refresh();
              note(t("saved"));
            })}>{t("saveText")}</button>
            <button className="materials-secondary" onClick={() => { setPages(details.pages); setEditText(false); }}>{t("cancel")}</button>
          </div>}
        </section>
      </section>
      <div className="materials-study">
        {staff && <section className="materials-panel">
          <h3><Sparkles size={19} />{t("generation")}</h3>
          <label>{t("startingChunk")}<input type="number" min={1} max={1001} value={firstChunk}
            onChange={(event) => setFirstChunk(Math.min(1001, Math.max(1, Number(event.target.value))))} /></label>
          <GenerationPanel language={language} path={path + "/generation"} offset={firstChunk - 1} run={run} refresh={refresh} note={note} />
        </section>}
        {material.packs.length > 0 && <section className="materials-panel">
          <h3><BookOpen size={19} />{t(staff ? "packs" : "studentBooks")}</h3>
          {staff ? material.packs.map((pack) => <div className="materials-pack" key={pack.id}>
            <span>#{pack.id} · {t(pack.published ? "published" : "draft")}</span>
            {!pack.published && <button className="materials-secondary" onClick={() => run(async () => {
              await api(`/courses/${course.id}/packs/${pack.id}`, "PATCH", {});
              await refresh();
              note(t("publishedPack"));
            })}>{t("publishPack")}</button>}
          </div>) : <button className="materials-secondary" onClick={() => go("library")}><BookOpen size={17} />{t("openPack")}</button>}
        </section>}
      </div>
    </div>
  </>;
}

export function MaterialsCenter({ owner, staff, courseId, selectCourse, run, refresh, note, go, openMaterialId }: {
  owner: number; staff: boolean; courseId: number; openMaterialId?: number; selectCourse: (id: number) => void; run: Run;
  refresh: () => Promise<void>; note: (message: string) => void; go: (view: string) => void;
}) {
  const [language, setLanguage] = useState<Language>("ar");
  const [courses, setCourses] = useState<Course[]>();
  const [error, setError] = useState("");
  const [selectedCourse, setSelectedCourse] = useState<number>();
  const [selection, setSelection] = useState<Selection>();
  const [details, setDetails] = useState<Details>();
  const [editor, setEditor] = useState<Editor>();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | Format>("all");
  const [sort, setSort] = useState("newest");
  const [layout, setLayout] = useState("grid");
  const [views, setViews] = useState(() => loadViews(owner));
  const catalogRequest = useRef(0);
  const detailRequest = useRef(0);
  const t: Translate = (key) => copy[key][language === "ar" ? 0 : 1];
  const Back = language === "ar" ? ArrowRight : ArrowLeft;

  const load = useCallback(async () => {
    const sequence = ++catalogRequest.current;
    setError("");
    try {
      const data = await api<Course[]>("/materials/library");
      if (sequence === catalogRequest.current) setCourses(data);
    } catch (problem) {
      if (sequence === catalogRequest.current) setError(problem instanceof Error ? problem.message : "");
    }
  }, []);
  useEffect(() => {
    void load();
    return () => { catalogRequest.current++; detailRequest.current++; };
  }, [load]);
  const reload = async () => { await Promise.all([load(), refresh()]); };
  const course = courses?.find((item) => item.id === selectedCourse);
  const detailCourse = courses?.find((item) => item.id === selection?.course);
  const material = detailCourse?.materials.find((item) => item.id === selection?.material);
  useEffect(() => {
    if (!openMaterialId) return;
    const targetCourse = courses?.find((item) => item.id === courseId);
    const target = targetCourse?.materials.find((item) => item.id === openMaterialId);
    if (targetCourse && target) openMaterial(targetCourse, target);
  }, [courses, courseId, openMaterialId]);


  const openCourse = (id: number) => {
    detailRequest.current++;
    selectCourse(id);
    setSelectedCourse(id);
    setSelection(undefined);
    setDetails(undefined);
    setQuery("");
    setFilter("all");
  };
  const openMaterial = (item: Course, selected: Material) => {
    const sequence = ++detailRequest.current;
    const active = { course: item.id, material: selected.id };
    selectCourse(item.id);
    setSelectedCourse(item.id);
    setSelection(active);
    setDetails(undefined);
    run(async () => {
      try {
        const data = await api<Details>(materialPath(item.id, selected.id));
        if (sequence !== detailRequest.current) return;
        setDetails(data);
        if (!staff) {
          setViews((previous) => {
            const next = [active, ...previous.filter((view) => view.course !== active.course || view.material !== active.material)].slice(0, 12);
            try { localStorage.setItem(`manara-material-views:${owner}`, JSON.stringify(next)); } catch { /* Storage may be disabled. */ }
            return next;
          });
        }
      } catch (problem) {
        if (sequence !== detailRequest.current) return;
        setSelection(undefined);
        throw problem;
      }
    });
  };
  const download = (item: Course, selected: Material) => run(async () => {
    if (!selected.attachment) return;
    const blob = await api<Blob>(materialPath(item.id, selected.id) + "/download", "GET", undefined, false, "blob");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = selected.attachment;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const submitEditor = async (id: number, form: FormData, progress: (value: number) => void) => {
    if (!editor) return;
    if (editor.kind === "upload") {
      const created = await uploadForm<Details & { id: number }>(materialPath(id), form, progress);
      openCourse(id);
      setSelection({ course: id, material: created.id });
      setDetails(created);
      note(t("uploaded"));
    } else if (editor.material && editor.course) {
      const path = materialPath(editor.course.id, editor.material.id);
      if (editor.kind === "delete") {
        await api(path, "DELETE");
        if (material?.id === editor.material.id) setSelection(undefined);
        note(t("deleted"));
      } else {
        await api(path, "PATCH", {
          title: form.get("title"), topic: form.get("topic"), description: form.get("description"), published: form.get("published") === "1",
        });
        note(t("saved"));
      }
    }
    setEditor(undefined);
    await load();
    if (id === courseId) await refresh();
  };

  const all = (courses ?? []).flatMap((item) => item.materials.map((entry) => ({ course: item, material: entry })));
  type Entry = typeof all[number];
  const newest = (a: Entry, b: Entry) => b.material.created_at.localeCompare(a.material.created_at) || b.material.id - a.material.id;
  const search = query.trim().toLocaleLowerCase(language);
  const listing = all.filter(({ course: item, material: entry }) =>
    (!course || item.id === course.id) && (filter === "all" || formatOf(entry) === filter)
    && [entry.title, entry.description, entry.topic].some((value) => value?.toLocaleLowerCase(language).includes(search)))
    .sort(sort === "name" ? (a, b) => a.material.title.localeCompare(b.material.title, language) : sort === "oldest" ? (a, b) => newest(b, a) : newest);
  const recent = [...all].sort(newest).slice(0, 4);
  const viewed = views.flatMap((item) => all.find((entry) => entry.material.id === item.material && entry.course.id === item.course) ?? []).slice(0, 4);
  const gallery = (entries: Entry[], mode = "grid") => <div className={`materials-gallery ${mode}`}>
    {entries.map(({ course: item, material: entry }) => <MaterialCard key={entry.id} course={item}
      material={entry} staff={staff} t={t} language={language} open={() => openMaterial(item, entry)}
      download={() => download(item, entry)} edit={(kind) => setEditor({ kind, course: item, material: entry })} />)}
  </div>;
  const add = () => setEditor({ kind: "upload", course });

  return <section className="materials-center" dir={language === "ar" ? "rtl" : "ltr"} lang={language}>
    <div className="materials-hero">
      <div><span className="materials-hero-icon"><FolderOpen size={24} aria-hidden="true" /></span>
        <h1 data-guide-target="material-title">{t(staff ? "teacherTitle" : "studentTitle")}</h1><p>{t(staff ? "teacherIntro" : "studentIntro")}</p></div>
      <div className="materials-hero-actions">
        <div className="materials-language" role="group" aria-label={t("language")}>
          <button lang="ar" aria-pressed={language === "ar"} onClick={() => setLanguage("ar")}>العربية</button>
          <button lang="en" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>English</button>
        </div>
        {staff && <button className="materials-primary" data-guide-target="material-upload" disabled={!courses?.length} onClick={add}><FileUp size={18} />{t("add")}</button>}
      </div>
    </div>
    {error && <div className="materials-error" role="alert">{error} <button className="materials-secondary" onClick={() => void load()}>{t("retry")}</button></div>}
    {!courses && !error && <div className="materials-gallery grid" role="status" aria-label={t("loading")}>
      {[1, 2, 3].map((item) => <div key={item} className="materials-skeleton" />)}
    </div>}
    {courses && <>
      {course && <nav className="materials-breadcrumbs" aria-label={t("courses")}>
        <button onClick={() => { detailRequest.current++; setSelectedCourse(undefined); setSelection(undefined); setQuery(""); }}>
          <Back size={16} />{t("courses")}
        </button><span aria-hidden="true">/</span>
        {selection ? <button onClick={() => openCourse(course.id)}>{course.title}</button> : <span>{course.title}</span>}
        {selection && material && <><span aria-hidden="true">/</span><span>{material.title}</span></>}
      </nav>}
      {selection && detailCourse ? <>
        <button className="materials-secondary" onClick={() => openCourse(detailCourse.id)}><Back size={16} />{t("back")}</button>
        {material && details ? <MaterialDetails key={material.id} material={material} course={detailCourse} details={details}
          staff={staff} t={t} language={language} run={run} refresh={reload} note={note} go={go} download={() => download(detailCourse, material)}
          openEditor={(kind) => setEditor({ kind, course: detailCourse, material })} />
          : <div className="materials-skeleton" role="status" aria-label={t("loading")} />}
      </> : <>
        <label className="materials-search"><Search size={21} aria-hidden="true" /><input type="search" aria-label={t("search")}
          placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        {!course && !search && <>
          <section><h2>{t("courses")}</h2>
            {courses.length ? <div className="materials-courses">
              {courses.map((item) => <article className="materials-course" key={item.id}>
                <div className={`materials-cover cover-${item.id % 4}`}><BookOpen size={31} aria-hidden="true" />
                  <h3 dir="auto">{item.title}</h3>
                </div>
                <div className="materials-course-content">
                  {item.description && <p dir="auto">{item.description}</p>}
                  <div className="materials-card-meta">
                    {!staff && item.teacher && <span dir="auto"><Users size={15} />{item.teacher}</span>}
                    <span><File size={15} />{item.materials.length} {t("count")}</span>
                    {staff && item.student_count !== undefined && <span><Users size={15} />{item.student_count} {t("learners")}</span>}
                    {!staff && item.materials[0] && <span><Clock3 size={15} />{t("activity")} · {dateLabel(item.materials[0].created_at, language)}</span>}
                  </div>
                  <button className="materials-secondary" onClick={() => openCourse(item.id)}>{t("openCourse")} <span className="materials-sr">{item.title}</span></button>
                </div>
              </article>)}
            </div> : <p className="materials-empty">{t("noCourses")}</p>}
          </section>
          {!staff && viewed.length > 0 && <section><h2>{t("viewed")}</h2>{gallery(viewed)}</section>}
          {!staff && recent.length > 0 && <section><h2>{t("recent")}</h2>{gallery(recent)}</section>}
        </>}
        {(course || search) && <section>
          <div className="materials-section-heading"><h2 dir="auto">{course?.title ?? t("searchResults")}</h2><span>{listing.length} {t("count")}</span></div>
          {staff && course && <CourseGenerationPanel key={course.id} course={course.id} language={language} refresh={reload}
            review={() => { selectCourse(course.id); go("review"); }} />}
          <div className="materials-toolbar">
            <div className="materials-filters" role="group" aria-label={t("all")}>
              {(["all", ...formats] as const).map((kind) => <button key={kind} aria-pressed={filter === kind}
                onClick={() => setFilter(kind)}>{t(kind)}</button>)}
            </div>
            <div className="materials-toolbar-options">
              <select aria-label={t("sort")} value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="newest">{t("newest")}</option><option value="oldest">{t("oldest")}</option><option value="name">{t("name")}</option>
              </select>
              <button className="materials-icon-button" aria-label={t("grid")} aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><Grid2X2 size={18} /></button>
              <button className="materials-icon-button" aria-label={t("list")} aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={19} /></button>
            </div>
          </div>
          {listing.length ? gallery(listing, layout) : <div className="materials-empty">
            <FolderOpen size={30} /><h3>{t(search || filter !== "all" ? "noResults" : "empty")}</h3>
            {!search && filter === "all" && <><p>{t(staff ? "emptyTeacher" : "emptyStudent")}</p>
              {staff && <button className="materials-primary" onClick={add}>{t("add")}</button>}</>}
          </div>}
        </section>}
      </>}
    </>}
    {editor && <MaterialEditor editor={editor} courses={courses ?? []} t={t} close={() => setEditor(undefined)} submit={submitEditor} />}
  </section>;
}
