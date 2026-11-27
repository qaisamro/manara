import { useRef, useState } from "react";
import { api, type CourseData, type ExamKind } from "./data";
import { examKinds, examLevels, QuestionEditor } from "./question-editor";
import { OralSettingsFields, oralDefaults } from "./oral-exam";

const kinds = Object.keys(examKinds) as ExamKind[];

function activeDrafts(data: CourseData, ids: number[], difficulty: string) {
  return data.questions.filter((q) => q.ai_generated && q.points != null && q.level === difficulty
    && (q.status === "draft" || q.status === "approved") && !ids.includes(q.id));
}
type Counts = Record<ExamKind, number>;
type Settings = {
  title: string; minutes: number; seconds_per_question: number; points: number;
  students: number; kind_counts: Counts; difficulty?: string; question_ids?: number[];
};
type Preview = {
  available: Counts; missing: Counts; points?: number; token?: string;
  questions: { id: number; text: string; kind: ExamKind; level: keyof typeof examLevels; answer: string; options: string[]; points: number }[];
};

export function BankExamForm({ data, base, run, refresh, onSent, allowOral }: {
  data: CourseData;
  base: string;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  onSent: (id: number) => Promise<void>;
  allowOral: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [counts, setCounts] = useState<Counts>({ open: 0, true_false: 0, mcq: 0 });
  const [difficulty, setDifficulty] = useState("");
  const [busy, setBusy] = useState("");
  const [aiOnly, setAiOnly] = useState(false);
  const [ids, setIds] = useState<number[]>([]);
  const [preview, setPreview] = useState<{ result: Preview; settings: Settings }>();
  const [notice, setNotice] = useState("");
  const [sent, setSent] = useState(false);
  const [oral, setOral] = useState(oralDefaults);
  const selected = data.questions.filter((q) => ids.includes(q.id));
  const previous = activeDrafts(data, ids, difficulty);
  const approved = selected.filter((q) => q.status === "approved");
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const activeLevel = Boolean(difficulty);
  const recipientLimit = Math.min(data.exam_recipient_count ?? 100, 100);
  const invalidCounts = total < 1 || total > 100 || Object.values(counts).some(count => !Number.isInteger(count) || count < 0);
  const cannotGenerate = Boolean(busy) || sent || invalidCounts;
  const cannotPrepare = cannotGenerate || recipientLimit === 0;
  const missing = preview?.result.missing;
  const shortage = missing && Object.values(missing).some(Boolean);

  function invalidate() {
    setPreview(undefined);
    setSent(false);
  }

  function settings(): Settings {
    const fields = new FormData(form.current!);
    return {
      title: String(fields.get("title")), minutes: Number(fields.get("minutes")),
      seconds_per_question: Number(fields.get("seconds")), points: Number(fields.get("points")),
      students: Number(fields.get("students")), kind_counts: counts,
      ...(activeLevel ? { difficulty } : {}),
      ...(activeLevel && approved.length ? { question_ids: approved.map((q) => q.id) } : {}),
    };
  }

  function checkDrafts() {
    return kinds.every((kind) => approved.filter((q) => q.kind === kind && q.level === difficulty).length === counts[kind]);
  }

  function generate(fillMissing: boolean) {
    if (!form.current || cannotGenerate) return;
    if (!activeLevel) {
      setNotice("اختر مستوى صعوبة محددًا لتوليد الأسئلة.");
      return;
    }
    const values = settings();
    const cloudConsent = new FormData(form.current).has("cloud_consent");
    if (!cloudConsent) {
      setNotice("فعّل الموافقة على استخدام المزوّد السحابي لبدء توليد الأسئلة.");
      return;
    }
    if (!Number.isInteger(values.points) || values.points < 1 || values.points > 100) {
      setNotice("أدخل علامة صحيحة من 1 إلى 100 لكل سؤال.");
      return;
    }
    setNotice("");
    setBusy("جارٍ توليد الأسئلة من مواد المساق…");
    if (!fillMissing) setAiOnly(true);
    run(async () => {
      let generated = 0;
      try {
        for (const kind of kinds) {
          const existing = selected.filter((q) => q.level === difficulty && q.kind === kind
            && (q.status === "draft" || (!fillMissing && q.status === "approved"))).length;
          let remaining = Math.max(0, (fillMissing ? missing?.[kind] ?? 0 : counts[kind]) - existing);
          let offset = 0;
          let emptyBatches = 0;
          for (let batch = 0; remaining > 0 && emptyBatches < 3 && batch < 29; batch++) {
            const reply: { ids: number[]; next_offset: number } = await api(base + "/exams/generate", "POST", {
              kind, level: difficulty, points: values.points, count: Math.min(remaining, 4), offset, cloud_consent: cloudConsent,
            });
            offset = reply.next_offset;
            if (!reply.ids.length) {
              emptyBatches++;
              continue;
            }
            emptyBatches = 0;
            generated += reply.ids.length;
            remaining -= reply.ids.length;
            setIds((current) => [...current, ...reply.ids]);
          }
          if (remaining) setNotice("لم تتوفر أدلة كافية لتوليد كل الأسئلة المطلوبة. راجع المسودات أو جرّب مواد إضافية.");
        }
      } finally {
        setBusy("");
        if (generated) {
          setPreview(undefined);
          await refresh();
        }
      }
    });
  }

  return (
    <section className="card" aria-labelledby="exam-type-title">
      <h2 id="exam-type-title">اختبار من بنك الأسئلة حسب النوع</h2>
      <p>يبدأ المؤقّت عند التأكيد والإرسال. يعرض النظام نموذجًا كاملاً قبل الإرسال.</p>
      <form ref={form} aria-labelledby="exam-type-title" onChange={invalidate} onSubmit={(event) => {
        event.preventDefault();
        if (cannotPrepare) return;
        if (aiOnly && !checkDrafts()) {
          setNotice("اعتمد العدد المطلوب من المسودات لكل نوع قبل معاينة اختبار الذكاء الاصطناعي.");
          return;
        }
        const values = settings();
        setNotice("");
        setBusy("جارٍ إعداد المعاينة…");
        run(async () => {
          try {
            const result = await api<Preview>(base + "/exams/preview", "POST", values);
            setPreview({ result, settings: values });
          } finally {
            setBusy("");
          }
        });
      }}>
        <fieldset disabled={Boolean(busy)}>
          <legend>إعدادات الاختبار</legend>
          <div className="fields">
            <label>اسم اختبار البنك<input name="title" required maxLength={150} /></label>
            <label>المدة الكلية بالدقائق<input name="minutes" type="number" min="1" max="180" required defaultValue={30} /></label>
            <label>وقت كل سؤال بالثواني<input name="seconds" type="number" min="1" max="300" required defaultValue={30} /></label>
            <label>العلامة الافتراضية لكل سؤال<input name="points" type="number" min="1" max="100" required defaultValue={2} /></label>
            <label>عدد الطلاب المستلمين<input name="students" type="number" min="1" max={Math.max(1, recipientLimit)} required defaultValue={Math.min(5, recipientLimit)} disabled={!recipientLimit} /></label>
            <label>صعوبة الاختبار
              <select value={difficulty} onChange={(e) => { setDifficulty(e.target.value); setAiOnly(false); }}>
                <option value="">توزيع متوازن</option>
                {Object.entries(examLevels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          {!recipientLimit && <p role="status">يمكنك توليد مسودات الآن. سجّل طلابًا في المساق لتتمكن من معاينة الاختبار وإرساله.</p>}
          <div className="fields">
            {kinds.map((kind) => {
              const available = preview?.result.available[kind] ?? (activeLevel ? undefined : data.exam_bank?.[kind]);
              return <div key={kind}>
                <label>{examKinds[kind]}
                  <input type="number" min="0" max="100" required value={counts[kind]} aria-describedby={"exam-bank-" + kind}
                    onChange={(event) => setCounts((old) => ({ ...old, [kind]: Number(event.target.value) }))} />
                </label>
                <small id={"exam-bank-" + kind}>
                  {available !== undefined && <>متاح: {available}{counts[kind] > available && " · العدد المطلوب يتجاوز المتاح"}</>}
                </small>
              </div>;
            })}
          </div>
          <p role="status">إجمالي الأسئلة: {total}{total > 100 ? " · الحد الأقصى 100 سؤال" : ""}</p>
          <label className="check"><input type="checkbox" name="cloud_consent" />
            أوافق على إرسال مقتطفات من مواد المساق إلى مزوّد التوليد السحابي المُهيّأ لهذه العملية
          </label>
          {!activeLevel && <small>حدّد مستوى الصعوبة لتوليد الأسئلة بالذكاء الاصطناعي.</small>}
          <div className="actions">
            <button disabled={cannotPrepare}>معاينة الاختبار</button>
            <button type="button" className="secondary" disabled={cannotGenerate} onClick={() => generate(false)}>توليد اختبار كامل بالذكاء الاصطناعي</button>
            {previous.length > 0 && <label>إضافة سؤال مولّد سابقًا
              <select value="" onChange={(event) => {
                if (event.target.value) setIds((current) => [...current, Number(event.target.value)]);
              }}>
                <option value="">اختر سؤالًا</option>
                {previous.map((q) => <option key={q.id} value={q.id}>{q.text}</option>)}
              </select>
            </label>}
            {activeLevel && shortage && <button type="button" className="secondary" disabled={cannotPrepare} onClick={() => generate(true)}>توليد الأسئلة الناقصة</button>}
            {aiOnly && <button type="button" className="secondary" onClick={() => { setAiOnly(false); setIds([]); invalidate(); }}>استخدام بنك الأسئلة</button>}
          </div>
        </fieldset>
        {allowOral && <details className="oral-interview">
          <summary>المقابلة الشفوية</summary>
          <OralSettingsFields settings={oral} setSettings={setOral} />
        </details>}
      </form>
      {busy && <p role="status">{busy}</p>}
      {notice && <p role="status">{notice}</p>}
      {selected.length > 0 && <section aria-label="مراجعة الأسئلة المولّدة">
        <h3>مراجعة الأسئلة المولّدة</h3>
        <p>راجع الاقتباس والإجابة والعلامة، ثم اعتمد الأسئلة التي تريد إدراجها.</p>
        {selected.map((q) => <details className="card" key={q.id}>
          <summary>{q.text} · {q.status === "approved" ? "معتمد" : q.status === "rejected" ? "مرفوض" : "مسودة"}</summary>
          <blockquote>{q.quote} <small>الصفحة {q.page}</small></blockquote>
          <QuestionEditor key={JSON.stringify(q)} question={q} base={base} run={run} refresh={refresh} onSaved={invalidate} />
          <button type="button" className="secondary" onClick={() => { setIds((current) => current.filter((id) => id !== q.id)); invalidate(); }}>إزالة من هذا الاختبار</button>
        </details>)}
      </section>}
      {shortage && <p role="status">
        ينقص البنك المعتمد {kinds.filter((kind) => missing[kind] > 0)
          .map((kind) => examKinds[kind] + " (" + missing[kind] + ")").join("، ")}.
        {activeLevel ? " اعتمد المسودات أو ولّد الأسئلة الناقصة." : " يمكنك اختيار مستوى صعوبة لتوليد الناقص."}
      </p>}
      {preview?.result.token && <section aria-label="معاينة نموذج الطالب">
        <h3>معاينة نموذج الطالب</h3>
        <p>{preview.result.questions.length} سؤال · {preview.result.points} علامة · {preview.settings.minutes} دقيقة</p>
        <ol>
          {preview.result.questions.map((q) => <li className="card" key={q.id}>
            <strong>{q.text}</strong>
            <p>{examKinds[q.kind]} · {examLevels[q.level]} · {q.points} علامة</p>
            {q.options.length > 0 && <ul>{q.options.map((option) => <li key={option}>{option}</li>)}</ul>}
            <p>الإجابة الصحيحة — {q.answer}</p>
          </li>)}
        </ol>
        <button disabled={cannotPrepare} onClick={() => {
          setBusy("جارٍ إرسال الاختبار…");
          run(async () => {
            try {
              const { id } = await api<{ id: number }>(base + "/exams", "POST", {
                ...preview.settings, preview_token: preview.result.token, send_now: true,
                ...(allowOral && oral.enabled ? { oral } : {}),
              });
              setSent(true);
              await onSent(id);
            } finally {
              setBusy("");
            }
          });
        }}>إنشاء وإرسال الاختبار</button>
        {sent && <p role="status">أُرسلت نماذج الاختبار وبدأ المؤقّت.</p>}
      </section>}
    </section>
  );
}
