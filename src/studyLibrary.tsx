import { recordPractice } from "./mastery-data";
import { useEffect, useRef, useState } from "react";
import { BookOpen, CheckCircle2, Download, HardDrive, Library, Search, Trash2, WifiOff } from "lucide-react";
import {
  deletePack, downloadStudyPack, editPackEvents, installPack, localPack, matches,
  type BookMetadata, type CourseData, type LocalPack,
} from "./data";
import "./studyLibrary.css";

type Language = "ar" | "en";
type Run = (work: () => Promise<void>) => void;
type DownloadState =
  | { phase: "download"; percentage: number | null }
  | { phase: "saving" }
  | { phase: "failed"; message: "downloadError" | "invalid" | "storageError" }
  | { phase: "cancelled" };

const words = {
  library: ["مكتبة الدراسة", "Study library"],
  intro: ["نزّل كتب مساقاتك واقرأ الملخصات وراجع البطاقات وحل التدريبات دون اتصال.",
    "Download books from your courses to read summaries, review flashcards and practise offline."],
  available: ["الكتب المتاحة", "Available books"],
  installed: ["الكتب المثبتة", "Installed books"],
  none: ["لا توجد كتب مثبتة بعد", "No books installed yet"],
  noneHelp: ["نزّل كتابًا من الكتب المتاحة ليظهر هنا.", "Download an available book and it will appear here."],
  noneAvailable: ["لا توجد كتب منشورة لهذا المساق بعد.", "There are no published books for this course yet."],
  search: ["ابحث بالعنوان أو الموضوع أو المساق", "Search by title, subject or course"],
  allSubjects: ["كل الموضوعات", "All subjects"],
  subject: ["تصفية حسب الموضوع", "Filter by subject"],
  noMatch: ["لا توجد كتب مطابقة للبحث.", "No books match your search."],
  download: ["تنزيل الكتاب", "Download book"],
  done: ["تم التثبيت", "Installed"],
  open: ["فتح الكتاب", "Open book"],
  remove: ["إزالة من الكتب المثبتة", "Remove from installed books"],
  removeUnsynced: ["لهذا الكتاب تقدّم لم يُزامَن بعد. هل تريد إزالة الكتاب وحذف هذا التقدّم من الجهاز؟",
    "This book has unsynced progress. Remove the book and discard that progress from this device?"],
  downloading: ["جارٍ تنزيل الكتاب", "Downloading book"],
  saving: ["جارٍ التحقق والحفظ على الجهاز", "Verifying and saving on this device"],
  cancel: ["إلغاء التنزيل", "Cancel download"],
  cancelled: ["توقّف التنزيل. يمكنك المحاولة مرة أخرى عند الاتصال.", "Download interrupted. You can try again when online."],
  retry: ["إعادة محاولة التنزيل", "Retry download"],
  downloadError: ["تعذّر تنزيل الكتاب. تحقق من اتصالك وحاول مرة أخرى.", "The book could not be downloaded. Check your connection and try again."],
  invalid: ["وصل محتوى غير صالح، فلم يُحفَظ الكتاب. أعد التنزيل.", "The content was invalid and the book was not saved. Try downloading again."],
  storageError: ["تعذّر حفظ الكتاب على هذا الجهاز. تحقق من مساحة التخزين وإعدادات المتصفح.", "Could not save the book to this device. Check storage space and browser settings."],
  loading: ["جارٍ تحميل الكتب المتاحة…", "Loading available books…"],
  offline: ["أنت دون اتصال. يمكنك فتح الكتب المثبتة على هذا الجهاز.", "You’re offline. Books installed on this device are available."],
  updated: ["آخر تحديث", "Updated"],
  pending: ["بانتظار المزامنة", "Pending sync"],
  terms: ["المصطلحات", "Key terms"],
  cards: ["بطاقات المراجعة", "Flashcards"],
  next: ["البطاقة التالية", "Next card"],
  previous: ["البطاقة السابقة", "Previous card"],
  practice: ["التدريبات", "Practice"],
  correct: ["صحيح.", "Correct."],
  incorrect: ["راجع الإجابة.", "Review the answer."],
  reference: ["وردت العبارة في المقطع المرجعي للكتاب.", "The statement appeared in the book’s source passage."],
  back: ["العودة إلى الكتب", "Back to books"],
  language: ["لغة مكتبة الدراسة", "Study library language"],
} as const;
type Translate = (key: keyof typeof words) => string;

function dateLabel(value: string, language: Language) {
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(date);
}

function metadata(pack: LocalPack): BookMetadata {
  return pack.book ?? { title: pack.content.title, subject: "", courseTitle: "" };
}

function BookReader({ book, run, refresh, t, close }: {
  book: LocalPack; run: Run; refresh: () => Promise<void>; t: Translate; close: () => void;
}) {
  const [card, setCard] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [feedback, setFeedback] = useState<Record<number, string>>({});
  const { summary, terms, cards } = book.content;
  const practice = book.content.practice ?? [];
  const move = (direction: number) => {
    setCard((index) => (index + direction + cards.length) % cards.length);
    setFlipped(false);
  };

  return <section className="study-reader" aria-labelledby="study-reader-title">
    <div className="study-section-heading">
      <h2 id="study-reader-title" dir="auto">{metadata(book).title}</h2>
      <button className="study-secondary" onClick={close}>{t("back")}</button>
    </div>
    <p className="study-summary" dir="auto">{summary}</p>
    {terms.length > 0 && <>
      <h3>{t("terms")}</h3>
      <div className="study-tags">{terms.map((term, index) => <span dir="auto" key={index}>{term}</span>)}</div>
    </>}
    {cards.length > 0 && <>
      <h3>{t("cards")}</h3>
      <button className="study-flash" dir="auto" aria-pressed={flipped} onClick={() => setFlipped(!flipped)}>
        {flipped ? cards[card].back : cards[card].front}
      </button>
      <div className="study-actions">
        <button className="study-secondary" disabled={cards.length < 2} onClick={() => move(-1)}>{t("previous")}</button>
        <span dir="ltr">{card + 1} / {cards.length}</span>
        <button className="study-secondary" disabled={cards.length < 2} onClick={() => move(1)}>{t("next")}</button>
      </div>
    </>}
    {practice.length > 0 && <h3>{t("practice")}</h3>}
    {practice.map((question, index) => <fieldset key={index} className="study-practice">
      <legend dir="auto">{question.text}</legend>
      <div className="study-actions">
        {question.options.map((option, optionIndex) => <button className="study-secondary" key={optionIndex}
          onClick={() => run(async () => {
            const result = matches(option, question.answer) ? t("correct") : t("incorrect");
            const explanation = question.explanation === "وردت العبارة في المقطع المرجعي للحزمة." ? t("reference") : question.explanation;
            setFeedback((old) => ({ ...old, [index]: result + " " + explanation }));
            const event = await recordPractice(book, question.text, option, matches(option, question.answer));
            await editPackEvents(book.key, (events) => [...events, event]);
            await refresh();
          })} dir="auto">{option}</button>)}
      </div>
      {feedback[index] && <p role="status" dir="auto">{feedback[index]}</p>}
    </fieldset>)}
  </section>;
}

export function LibraryView({ data, packs, refresh, owner, course, online, run, openPack }: {
  data?: CourseData; packs: LocalPack[]; refresh: () => Promise<void>; owner: number;
  course: number; online: boolean; run: Run; openPack?: number;
}) {
  const [language, setLanguage] = useState<Language>("ar");
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState("");
  const [selected, setSelected] = useState("");
  const [states, setStates] = useState<Record<string, DownloadState | undefined>>({});
  const active = useRef(new Map<string, AbortController>());
  const reader = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (openPack && packs.some((pack) => pack.id === openPack && pack.course === course)) setSelected(`${owner}:${course}:${openPack}`);
  }, [openPack, owner, course]);
  const t: Translate = (key) => words[key][language === "ar" ? 0 : 1];

  useEffect(() => {
    const downloads = active.current;
    return () => { downloads.forEach((controller) => controller.abort()); };
  }, []);
  useEffect(() => {
    if (!online) active.current.forEach((controller) => controller.abort());
  }, [online]);
  useEffect(() => {
    if (selected && reader.current) {
      reader.current.focus({ preventScroll: true });
      reader.current.scrollIntoView({ block: "start" });
    }
  }, [selected]);

  const materials = new Map(data?.materials.map((material) => [material.id, material]));
  const installed = new Map(packs.map((pack) => [pack.key, pack]));
  const available = (data?.packs ?? []).filter((pack) => pack.published).map((pack) => {
    const material = materials.get(pack.material_id);
    return { ...pack, key: `${owner}:${course}:${pack.id}`,
      book: { title: material?.title ?? installed.get(`${owner}:${course}:${pack.id}`)?.content.title ?? `#${pack.id}`,
        subject: material?.topic ?? "", courseTitle: data?.course.title ?? "" } };
  });
  const availableByKey = new Map(available.map((pack) => [pack.key, pack.book]));
  const recommendedTitle = openPack ? availableByKey.get(`${owner}:${course}:${openPack}`)?.title : undefined;
  useEffect(() => {
    if (recommendedTitle && !installed.has(`${owner}:${course}:${openPack}`)) setQuery(recommendedTitle);
  }, [recommendedTitle, owner, course, openPack]);
  const info = (pack: LocalPack) => pack.book ?? availableByKey.get(pack.key) ?? metadata(pack);
  const subjects = [...new Set([...available.map((entry) => entry.book.subject), ...packs.map((pack) => info(pack).subject)].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, language));
  const selectedSubject = subjects.includes(subject) ? subject : "";
  const normalize = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase(language);
  const terms = normalize(query.trim()).split(/\s+/);
  const matchesSearch = (book: BookMetadata) => (!selectedSubject || book.subject === selectedSubject)
    && terms.every((term) => normalize([book.title, book.subject, book.courseTitle].join(" ")).includes(term));
  const current = installed.get(selected);

  const update = (key: string, state?: DownloadState) => setStates((all) => ({ ...all, [key]: state }));
  const download = async (entry: (typeof available)[number]) => {
    if (!online || installed.has(entry.key) || active.current.has(entry.key)) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current.set(entry.key, controller);
    update(entry.key, { phase: "download", percentage: null });

    const save = async () => {
      signal.throwIfAborted();
      if (await localPack(entry.key)) return;
      const pack = await downloadStudyPack(`/courses/${course}/packs/${entry.id}`, entry.id, signal,
        (percentage) => update(entry.key, { phase: "download", percentage }));
      signal.throwIfAborted();
      update(entry.key, { phase: "saving" });
      await installPack({
        ...pack, book: entry.book, key: entry.key, owner, course, events: [],
      }, signal);
    };
    try {
      if (navigator.locks) {
        await navigator.locks.request("manara-download:" + entry.key, { signal }, save);
      } else {
        await save();
      }
      try { localStorage.setItem("manara-offline-owner", String(owner)); } catch { /* The book is already installed. */ }
      await refresh();
      update(entry.key);
      if (!signal.aborted) setSelected(entry.key);
    } catch (error) {
      const message = error instanceof Error && error.message === "integrity" ? "invalid"
        : error instanceof Error && error.message === "download" ? "downloadError" : "storageError";
      if (!signal.aborted) await refresh().catch(() => {});
      update(entry.key, signal.aborted ? { phase: "cancelled" } : { phase: "failed", message });
    } finally {
      active.current.delete(entry.key);
    }
  };

  const remove = (book: LocalPack) => run(async () => {
    if (book.events.length && !window.confirm(t("removeUnsynced"))) return;
    await deletePack(book.key);
    if (selected === book.key) setSelected("");
    await refresh();
  });
  const covers = (book: BookMetadata, id: number) => <div className={`study-cover study-cover-${id % 4}`}>
    <BookOpen size={29} aria-hidden="true" />
    {book.subject && <span dir="auto">{book.subject}</span>}
  </div>;

  return <section className="study-library" lang={language} dir={language === "ar" ? "rtl" : "ltr"}>
    <div className="study-hero">
      <div><span className="study-hero-icon"><Library size={24} aria-hidden="true" /></span>
        <h1 data-guide-target="library-title">{t("library")}</h1>
        <p>{t("intro")}</p>
      </div>
      <div className="study-languages" role="group" aria-label={t("language")}>
        <button lang="ar" aria-pressed={language === "ar"} onClick={() => setLanguage("ar")}>العربية</button>
        <button lang="en" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>English</button>
      </div>
    </div>
    {!online && <p className="study-offline" role="status"><WifiOff size={18} />{t("offline")}</p>}
    {current ? <div ref={reader} tabIndex={-1}>
      <BookReader key={current.key} book={current} run={run} refresh={refresh} t={t} close={() => setSelected("")} />
    </div> : <div className="study-search-row">
      <label className="study-search"><Search size={21} aria-hidden="true" />
        <input type="search" aria-label={t("search")} placeholder={t("search")} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {subjects.length > 0 && <select aria-label={t("subject")} value={selectedSubject} onChange={(event) => setSubject(event.target.value)}>
        <option value="">{t("allSubjects")}</option>
        {subjects.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>}
    </div>}
    <section className="study-section" aria-labelledby="installed-books-title">
      <h2 data-guide-target="pack-local" id="installed-books-title"><HardDrive size={20} aria-hidden="true" />{t("installed")}</h2>
      {!packs.length ? <div className="study-empty"><BookOpen size={28} aria-hidden="true" /><strong>{t("none")}</strong><p>{t("noneHelp")}</p></div>
        : !packs.some((book) => matchesSearch(info(book))) ? <p className="study-empty">{t("noMatch")}</p>
        : <div className="study-grid">{packs.filter((book) => matchesSearch(info(book))).map((book) => {
          const meta = info(book);
          return <article className="study-book" key={book.key}>
            {covers(meta, book.id)}
            <div className="study-book-body">
              <span className="study-installed"><CheckCircle2 size={15} aria-hidden="true" />{t("done")}</span>
              <h3 dir="auto">{meta.title}</h3>
              {meta.courseTitle && <p dir="auto">{meta.courseTitle}</p>}
              <p className="study-meta">{t("updated")} · {dateLabel(book.updated_at, language)} · {t("pending")}: {book.events.length}</p>
              <div className="study-actions">
                <button className="study-primary" onClick={() => setSelected(book.key)}><BookOpen size={17} />{t("open")}</button>
                <button className="study-secondary study-remove" onClick={() => remove(book)}><Trash2 size={16} />{t("remove")}</button>
              </div>
            </div>
          </article>;
        })}</div>}
    </section>
    {online && <section className="study-section" aria-labelledby="available-books-title">
      <h2 id="available-books-title"><Library size={20} aria-hidden="true" />{t("available")}</h2>
      {!data && course ? <p className="study-empty" role="status">{t("loading")}</p>
        : !available.length ? <p className="study-empty">{t("noneAvailable")}</p>
        : !available.some((entry) => matchesSearch(entry.book)) ? <p className="study-empty">{t("noMatch")}</p>
        : <div className="study-grid">{available.filter((entry) => matchesSearch(entry.book)).map((entry) => {
          const state = states[entry.key];
          const downloaded = installed.has(entry.key);
          const pending = !downloaded && (state?.phase === "download" || state?.phase === "saving");
          return <article className="study-book" key={entry.key}>
            {covers(entry.book, entry.id)}
            <div className="study-book-body">
              <h3 dir="auto">{entry.book.title}</h3>
              {entry.book.courseTitle && <p dir="auto">{entry.book.courseTitle}</p>}
              <p className="study-meta">{t("updated")} · {dateLabel(entry.updated_at, language)}</p>
              {downloaded ? <span className="study-installed"><CheckCircle2 size={16} />{t("done")}</span>
                : pending ? <div className="study-progress">
                  <progress max={100} value={state.phase === "saving" ? 100 : state.percentage ?? undefined} aria-label={t("downloading")} />
                  <span role="status">{state.phase === "saving" ? t("saving") : t("downloading") +
                    (state.percentage === null ? "…" : ` · ${state.percentage}%`)}</span>
                  {state.phase === "download" && <button className="study-secondary" onClick={() => active.current.get(entry.key)?.abort()}>{t("cancel")}</button>}
                </div>
                : <button className="study-secondary" data-guide-target="pack-download" onClick={() => void download(entry)}>
                  <Download size={17} />{t(state ? "retry" : "download")}
                </button>}
              {!downloaded && state?.phase === "failed" && <p className="study-error" role="alert">{t(state.message)}</p>}
              {!downloaded && state?.phase === "cancelled" && <p className="study-meta" role="status">{t("cancelled")}</p>}
            </div>
          </article>;
        })}</div>}
    </section>}
  </section>;
}
