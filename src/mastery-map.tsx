import { useEffect, useState } from "react";
import { BookOpen, GraduationCap, Map as MapIcon, Sparkles } from "lucide-react";
import { offlineStudyRecord, type LocalPack } from "./data";
import { cachedMastery, fetchMastery, MASTERY_CHANGED, summarize, type Concept, type Fact, type MasteryData, type Measure } from "./mastery-data";
import "./mastery.css";

export type MasteryDestination = { view: "materials" | "library" | "chat" | "bank"; material?: number; pack?: number; concept?: string; practice?: boolean };
const names = {
  ar: { mastered: "متقن", revision: "يحتاج مراجعة", support: "يحتاج دعمًا", insufficient: "أدلة غير كافية" },
  en: { mastered: "Mastered", revision: "Needs revision", support: "Needs support", insufficient: "Not enough evidence" },
};
type CachedChunk = { id: number; material_id?: number; title: string; page: number; text: string; topic?: string };
export function MasteryMap({ owner, course, title, student, online, packs, open }: {
  owner: number; course: number; title: string; student: boolean; online: boolean; packs: LocalPack[]; open: (destination: MasteryDestination) => void;
}) {
  const [language, setLanguage] = useState<"ar" | "en">("ar");
  const [data, setData] = useState<MasteryData>();
  const [pending, setPending] = useState<Fact[]>([]);
  const [passages, setPassages] = useState<CachedChunk[]>([]);
  const [reader, setReader] = useState<{ id: number; title: string }>();
  const [selected, setSelected] = useState("");
  const [problem, setProblem] = useState(false);
  const [synchronized, setSynchronized] = useState(false);
  const [unavailable, setUnavailable] = useState(0);
  const ar = language === "ar";
  const t = (a: string, en: string) => ar ? a : en;
  const label = (value: Measure) => names[language][value.state];
  const percentage = (value: number | null | undefined) => value == null ? "—" : value + "%";
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        if (student) {
          const local = await cachedMastery(owner, course);
          const source = await offlineStudyRecord<{ chunks: CachedChunk[] }>(owner + ":" + course + ":sources");
          if (!alive) return;
          setData(local.data);
          setPending(local.pending);
          setUnavailable(local.unavailable);
          setPassages(source?.value.chunks ?? []);
        }
        if (online) {
          const result = await fetchMastery(owner, course, student);
          if (alive) { setData(result); setSynchronized(true); setProblem(false); }
        }
      } catch { if (alive) setProblem(true); }
    };
    setSynchronized(false);
    void refresh();
    window.addEventListener(MASTERY_CHANGED, refresh);
    return () => { alive = false; window.removeEventListener(MASTERY_CHANGED, refresh); };
  }, [owner, course, online, student]);

  const now = Date.now() / 1000;
  const fallback = new Map<string, Concept>();
  for (const book of packs) {
    const name = book.book?.subject;
    if (!name) continue;
    const concept = fallback.get(name) ?? { name, materials: [] };
    concept.materials.push({ id: -book.id, title: book.book?.title ?? book.content.title, pack: book.id });
    fallback.set(name, concept);
  }
  for (const passage of passages) {
    if (!passage.topic || !passage.material_id) continue;
    const concept = fallback.get(passage.topic) ?? { name: passage.topic, materials: [] };
    if (!concept.materials.some((item) => item.id === passage.material_id)) {
      concept.materials.push({ id: passage.material_id, title: passage.title, pack: null });
    }
    fallback.set(passage.topic, concept);
  }
  const concepts = data?.concepts ?? [...fallback.values()];
  const facts = data?.facts ?? [];
  const measures = concepts.map((entry) => ({ entry, verified: summarize(facts.filter((fact) => fact.concept === entry.name), now),
    pending: pending.filter((fact) => fact.concept === entry.name) }));
  const measured = measures.filter(({ verified }) => verified.percent !== null);
  const overall = student ? (measured.length ? Math.round(measured.reduce((sum, item) => sum + item.verified.percent!, 0) / measured.length) : null) : data?.overall;
  const priority = measures.filter(({ verified }) => verified.state === "support" || verified.state === "revision")
    .sort((a, b) => a.verified.percent! - b.verified.percent!).at(0);
  const diagnostic = !priority && [...measures].filter(({ verified }) => verified.state === "insufficient")
    .sort((a, b) => b.verified.distinct - a.verified.distinct).at(0);
  const focus = concepts.find((entry) => entry.name === selected);
  const date = (at: number | null) => at ? new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(at * 1000) : "—";
  const resource = (item: Concept["materials"][number]) => {
    const installed = item.pack && packs.some((book) => book.id === item.pack);
    return <li key={item.id}><span dir="auto">{item.title}</span><div className="actions">
      {(online || passages.some((passage) => passage.material_id === item.id)) && item.id > 0 && <button className="secondary" onClick={() =>
        online ? open({ view: "materials", material: item.id }) : setReader(item)}>{t("فتح المادة", "Open material")}</button>}
      {student && installed && <button className="secondary" onClick={() => open({ view: "library", pack: item.pack! })}>
        {t("الملخص والبطاقات والتدريب", "Summary, flashcards and practice")}</button>}
      {student && online && !installed && item.pack && <button className="secondary" onClick={() => open({ view: "library", pack: item.pack! })}>
        {t("مكتبة الدراسة", "Study library")}</button>}
    </div></li>;
  };
  return <div className="mastery" lang={language} dir={ar ? "rtl" : "ltr"}>
    <header className="mastery-banner">
      <div><MapIcon size={26} aria-hidden="true" /><h1>{t("خريطة الإتقان", "Mastery Map")}</h1><p dir="auto">{title}</p></div>
      <div><strong>{percentage(overall)}</strong><p>{student ? t("متوسط المفاهيم المقاسة", "Average of measured concepts") : t("متوسط إتقان الصف", "Class mastery average")}</p>
        <small>{student ? measured.length + " / " + concepts.length : (data?.measured_cells ?? 0) + " / " + ((data?.students?.length ?? 0) * concepts.length)}
          {" · "}{student ? t("مفاهيم قابلة للقياس", "Concepts with evidence") : t("خلايا مقاسة", "Measured cells")}</small></div>
      <button className="secondary" onClick={() => setLanguage(ar ? "en" : "ar")}>{ar ? "English" : "العربية"}</button>
    </header>
    {student && <p role="status">{synchronized ? t("نتائج مؤكدة من الخادم", "Confirmed server results") : t("عرض من الجهاز", "On-device view")}
      {data && " · " + date(data.generated_at)}
      {pending.length > 0 && " · " + pending.length + " " + t("بانتظار المزامنة", "awaiting sync")}</p>}
    {!!unavailable && <p role="status">{t("بعض التدريبات تغيّر محتواها فلم تُحتسب في النتائج المؤكدة.", "Some exercises changed and were excluded from confirmed results.")}</p>}
    {problem && <p role="status">{t("تعذّر تحديث بيانات الإتقان. تُعرض المعلومات المحفوظة إن وُجدت.", "Could not refresh mastery. Saved information is shown when available.")}</p>}
    <div className="mastery-legend">{Object.entries(names[language]).map(([state, text]) => <span key={state} data-state={state}>{text}</span>)}</div>
    {student && priority && <section className="mastery-recommendation">
      <Sparkles size={22} aria-hidden="true" /><div><h2>{t("خطوتك التالية", "Your next step")}</h2>
      <p>{t("راجع", "Review")} <strong dir="auto">{priority.entry.name}</strong> · {percentage(priority.verified.percent)}</p></div>
      <button onClick={() => { setSelected(priority.entry.name); document.getElementById("mastery-focus")?.scrollIntoView({ block: "nearest" }); }}>
        {t("عرض خطة المراجعة", "View review plan")}</button>
    </section>}
    {student && diagnostic && <section className="mastery-recommendation">
      <div><h2>{t("تدريب أولي", "Initial practice")}</h2>
        <p>{t("ابدأ بتدريبات متنوعة في", "Start with varied practice on")} <strong dir="auto">{diagnostic.entry.name}</strong>.</p></div>
      <button onClick={() => {
        const book = diagnostic.entry.materials.find((item) => packs.some((pack) => pack.id === item.pack && pack.content.practice?.length));
        open(book?.pack ? { view: "library", pack: book.pack } : { view: "chat", concept: diagnostic.entry.name, practice: true });
      }}>
        {t("ابدأ تدريبًا قصيرًا", "Start short practice")}</button>
    </section>}
    {!concepts.length && <section className="card"><p>{t("ستظهر خريطة المساق بعد إضافة مواد تعليمية أو حفظها على الجهاز.", "Add or save course materials to see its mastery map.")}</p></section>}
    {student && <div className="mastery-grid">{measures.map(({ entry, verified, pending: local }) => {
      const estimated = local.length ? summarize([...facts.filter((fact) => fact.concept === entry.name), ...local], now) : null;
      return <article key={entry.name} className="mastery-concept" data-state={verified.state}>
        <span className="mastery-state">{label(verified)}</span><h2 dir="auto">{entry.name}</h2>
        <strong>{percentage(verified.percent)}</strong>
        {verified.percent !== null && <progress value={verified.percent} max={100} aria-label={entry.name} />}
        <p>{verified.attempts} {t("محاولة", "attempts")} · {verified.correct} {t("صحيحة", "correct")} · {verified.incorrect} {t("خاطئة", "incorrect")}{verified.partial > 0 && " · " + verified.partial + " " + t("جزئية", "partial")}</p>
        <small>{t("آخر نشاط", "Last activity")} · {date(verified.last_at)}</small>
        {estimated && <small>{t("تقدير محلي", "Local estimate")} {percentage(estimated.percent)} · {local.length} {t("غير مزامنة", "pending")}</small>}
        <button className="secondary" onClick={() => { setSelected(entry.name); requestAnimationFrame(() => document.getElementById("mastery-focus")?.scrollIntoView({ block: "nearest" })); }}>
          {t("المواد والتدريب", "Materials and practice")}</button>
      </article>;
    })}</div>}
    {!student && !!concepts.length && <>
      <section className="card"><h2>{t("أولويات الصف", "Class priorities")}</h2>
        <div className="mastery-grid">{[...concepts].map((entry) => {
          const cells = (data?.students ?? []).map((row) => row.cells[entry.name]).filter((value) => value && value.percent !== null);
          const attempts = cells.reduce((sum, cell) => sum + cell.attempts, 0);
          const failure = attempts ? Math.round(100 * cells.reduce((sum, cell) => sum + cell.incorrect, 0) / attempts) : null;
          return { entry, cells, failure, mastered: cells.filter((cell) => cell.state === "mastered").length,
            support: cells.filter((cell) => cell.state === "support").length, revision: cells.filter((cell) => cell.state === "revision").length };
        }).sort((a,b) => (b.failure ?? -1) - (a.failure ?? -1)).map(({ entry, cells, failure, mastered, support, revision }) =>
          <button key={entry.name} className="secondary mastery-topic" onClick={() => setSelected(entry.name)}>
            <strong dir="auto">{entry.name}</strong>
            <span>{cells.length ? Math.round(100 * (support + revision) / cells.length) + "% " + t("بحاجة إلى مراجعة أو دعم", "need revision or support")
              : t("أدلة غير كافية", "Not enough evidence")}</span>
            {failure !== null && <small>{failure}% {t("إجابات خاطئة في المحاولات المقاسة", "incorrect responses in measured attempts")}</small>}
            <small>{mastered} {t("متقن", "mastered")} · {support} {t("يحتاج دعمًا", "need support")} · {cells.length}/{data?.students?.length ?? 0} {t("مقاس", "measured")}</small>
          </button>)}</div>
      </section>
      <section className="card"><h2>{t("خريطة أداء الصف", "Class performance heatmap")}</h2>
        <div className="mastery-table" tabIndex={0} role="region" aria-label={t("أداء الطلاب حسب المفهوم", "Student performance by concept")}>
          <table><thead><tr><th scope="col">{t("الطالب", "Student")}</th>{concepts.map((entry) =>
            <th scope="col" key={entry.name}><button className="secondary" dir="auto" onClick={() => setSelected(entry.name)}>{entry.name}</button></th>)}
            <th scope="col">{t("اتجاه ٣٠ يومًا", "30-day trend")}</th></tr></thead>
            <tbody>{data?.students?.map((row) => <tr key={row.id}><th scope="row" dir="auto">{row.name}</th>
              {concepts.map((entry) => { const value = row.cells[entry.name]; return <td key={entry.name} data-state={value?.state ?? "insufficient"}
                aria-label={value ? label(value) : names[language].insufficient}>{percentage(value?.percent)}</td>; })}
              <td>{row.trend === null ? "—" : (row.trend > 0 ? "+" : "") + row.trend + " " + t("نقطة", "pts")}</td></tr>)}</tbody></table>
        </div>
      </section>
    </>}
    <section id="mastery-focus" hidden={!focus} className="card">
      {focus && <><h2 dir="auto"><BookOpen size={20} aria-hidden="true" /> {focus.name}</h2>
        <ul className="mastery-resources">{focus.materials.map(resource)}</ul>
        <button onClick={() => open({ view: student ? "chat" : "bank", concept: focus.name })}>
          <GraduationCap size={18} aria-hidden="true" /> {student ? t("مراجعة مع المساعد", "Review with tutor") : t("أسئلة المفهوم", "Concept questions")}
        </button>{student && <button className="secondary" onClick={() => open({ view: "chat", concept: focus.name, practice: true })}>
          {t("تدريب على هذا المفهوم", "Practice this concept")}
        </button>}</>}
    </section>
    {reader && <section className="card"><h2 dir="auto">{reader.title}</h2>
      <button className="secondary" onClick={() => setReader(undefined)}>{t("إغلاق المعاينة", "Close preview")}</button>
      {passages.filter((passage) => passage.material_id === reader.id).map((passage) => <article key={passage.id}>
        <h3>{t("الصفحة", "Page")} {passage.page}</h3><p dir="auto">{passage.text}</p></article>)}
    </section>}
    <details className="card"><summary>{t("كيف يُحسب الإتقان؟", "How is mastery calculated?")}</summary>
      <p>{t("يُعرض المؤشر بعد الإجابة عن ثلاثة أسئلة مختلفة على الأقل. يعتمد على أحدث إجابة لكل سؤال، مع وزن أكبر للأحدث والأصعب. تُستخدم نتائج الاختبارات المنشورة والتدريبات التي تحقّق منها الخادم. النتيجة المحلية تقدير حتى المزامنة.",
        "A score requires at least three different questions. The latest response per question counts, with greater weight for more recent and harder questions. Published exam results and server-verified practice are used. Local results are estimates until synced.")}</p>
    </details>
  </div>;
}

