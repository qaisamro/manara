import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { api, ApiError } from "./data";

type Run = (work: () => Promise<void>) => void;
type Result = { drafts: number; rejected: number; provider: string; model?: string; cached: boolean; milliseconds?: number; target?: number; warnings?: { text: string; reason: string }[] };
type Progress = { id: number; status: string; progress: number; message?: string; result?: Result };
const terminal = ["completed", "failed", "cancelled"];

export function GenerationPanel({ path, offset, run, refresh, note, language = "ar" }: {
  path: string; offset: number; run: Run; refresh: () => Promise<void>; note: (text: string) => void; language?: "ar" | "en";
}) {
  const t = (ar: string, en: string) => language === "ar" ? ar : en;
  const jobKey = "manara-generation:" + path;
  const [job, setJob] = useState<Progress | undefined>(() => {
    const id = Number(sessionStorage.getItem(jobKey));
    return id ? { id, status: "queued", progress: 0 } : undefined;
  });
  const [target, setTarget] = useState(10);
  const [fresh, setFresh] = useState(false);
  const [cloudConsent, setCloudConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pollError, setPollError] = useState("");
  const active = !!job && !terminal.includes(job.status);
  useEffect(() => {
    if (!active || !job) return;
    let disposed = false;
    let timer: number;
    let processing = false;
    const track = async () => {
      try {
        const next = await api<Progress>(path + "/" + job.id);
        if (disposed) return;
        if (!terminal.includes(next.status) && !processing) {
          processing = true;
          void api(path + "/" + job.id + "/process", "POST").catch(() => {}).finally(() => { processing = false; });
        }
        setPollError("");
        setJob(next);
        if (terminal.includes(next.status)) sessionStorage.removeItem(jobKey);
        if (next.status === "completed" && next.result) {
          const result = next.result;
          await refresh();
          const mode = result.cached ? t("محتوى مخزن", "Cached") : result.provider === "extractive" ? t("استخراج من المادة", "Extracted") : t("توليد مباشر", "Generated");
          const counts = t(`أضيفت ${result.drafts} مسودات، ورُفض ${result.rejected}`, `${result.drafts} drafts added, ${result.rejected} rejected`);
          const goal = result.target && result.drafts < result.target ? t(` · الهدف ${result.target}`, ` · Target ${result.target}`) : "";
          note(`${counts} · ${mode} · ${result.model ?? result.provider}${goal}`);
        }
        if (terminal.includes(next.status)) return;
      } catch {
        if (!disposed) setPollError(t("تعذر تحديث حالة المهمة. ستُعاد المحاولة.", "Unable to check progress. Retrying."));
      }
      if (!disposed) timer = window.setTimeout(track, 2000);
    };
    timer = window.setTimeout(track, 700);
    return () => { disposed = true; clearTimeout(timer); };
  }, [active, job?.id, path, language]);

  return <div className="generation-actions">
    <label>{t("دفعة الأسئلة", "Question batch")}
      <select value={target} disabled={active || submitting} onChange={event => setTarget(Number(event.target.value))}>
        <option value={10}>{t("حتى 10 أسئلة مفتوحة مع إجابات من المصدر", "Up to 10 open questions with sourced answers")}</option>
        <option value={2}>{t("دفعة قصيرة بصيغ متنوعة", "Short mixed-format batch")}</option>
      </select>
    </label>
    <label className="check"><input type="checkbox" checked={cloudConsent} onChange={e=>setCloudConsent(e.target.checked)} /> {t("أوافق على إرسال مقتطفات هذه المادة إلى أحد المزوّدين السحابيين المُهيّئين لهذه العملية", "I agree to send excerpts of this material to a configured cloud provider for this request")}</label>
    <label className="check"><input type="checkbox" checked={fresh} onChange={e=>setFresh(e.target.checked)} /> {t("طلب توليد مباشر", "Generate fresh content")}</label>
    <div className="actions">
      <button disabled={submitting || active} onClick={()=>run(async()=>{
        setSubmitting(true);
        try {
          const started = await api<Progress>(path,"POST",{offset,fresh,target,cloud_consent:cloudConsent});
          sessionStorage.setItem(jobKey,String(started.id));
          setJob(started);
          setCloudConsent(false);
        } finally { setSubmitting(false); }
      })}><Sparkles size={17} /> {t("توليد المسودات", "Generate drafts")}</button>
      {active && <button className="secondary" onClick={()=>run(async()=>{
        const stopped=await api<Progress>(path+"/"+job?.id,"DELETE");
        if (terminal.includes(stopped.status)) sessionStorage.removeItem(jobKey);
        setJob(stopped);
      })}>{t("إلغاء التوليد", "Cancel generation")}</button>}
    </div>
    {job && <div role="status"><progress max={100} value={job.progress} aria-label={t("تقدم التوليد", "Generation progress")} /> {job.progress}% · {({queued:t("في قائمة الانتظار", "Queued"),running:job.progress >= 85 ? t("حفظ المسودات", "Saving drafts") : job.progress >= 70 ? t("التحقق من المراجع", "Checking references") : job.progress >= 30 ? t("معالجة المقاطع لدى المزود", "Processing passages") : t("قراءة المادة", "Reading material"),completed:t("اكتمل", "Completed"),failed:t("تعذر التوليد", "Generation failed"),cancelled:t("أُلغيت المهمة", "Cancelled")} as Record<string,string>)[job.status]} {language === "ar" ? job.message : null}</div>}
    {pollError && <p role="alert">{pollError}</p>}
    {!!job?.result?.drafts && <p>{t("راجع صياغة المسودات ومطابقة كل سؤال لإجابته قبل اعتمادها.", "Review the drafts and verify each answer before approving.")}</p>}
    {!!job?.result?.warnings?.length && <details><summary>{t("ملاحظات التحقق", "Verification notes")}</summary><ul>
      {job.result.warnings.map((warning,i)=><li key={i}>{warning.text} · {({
        missing_source_quote:t("اقتباس غير مطابق", "Source quote does not match"),
        invalid_evidence_or_question:t("سؤال غير مكتمل أو مرجع غير صالح", "Incomplete question or invalid reference"),
        duplicate_or_similar_question:t("سؤال مكرر أو شديد التشابه", "Duplicate or near-duplicate question"),
        weak_lexical_overlap:t("ارتباط لفظي ضعيف يحتاج مراجعة", "Weak match requires review"),
      } as Record<string,string>)[warning.reason] ?? warning.reason}</li>)}
    </ul></details>}
  </div>;
}

type PlanItem = { id: number; title: string; passages: number };
type BatchState = { total: number; done: number; requested: number; drafts: number; failed: number; title: string; message?: string };
const pause = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

export function CourseGenerationPanel({ course, language, refresh, review }: { course: number; language: "ar" | "en"; refresh: () => Promise<void>; review: () => void }) {
  const t = (ar: string, en: string) => language === "ar" ? ar : en;
  const [consent, setConsent] = useState(false);
  const [requested, setRequested] = useState(10);
  const [state, setState] = useState<BatchState>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const execution = useRef<{ stopped: boolean } | null>(null);
  useEffect(() => () => { if (execution.current) execution.current.stopped = true; }, []);

  async function generate() {
    if (execution.current || !consent || !Number.isSafeInteger(requested) || requested < 1) return;
    const current = { stopped: false };
    execution.current = current;
    setBusy(true);
    setError("");
    setState(undefined);
    const base = "/courses/" + course;
    try {
      const plan = await api<PlanItem[]>(base + "/generation-plan");
      const batches = plan.flatMap(material => Array.from({ length: Math.ceil(material.passages / 4) }, (_, index) => ({ material, offset: index * 4 })))
        .sort((a, b) => a.offset - b.offset);
      const roundSizes = new Map<number, number>();
      for (const { offset } of batches) roundSizes.set(offset, (roundSizes.get(offset) ?? 0) + 1);
      if (!batches.length) throw new Error(t("لا توجد مواد تحتوي نصًا مستخرجًا في هذا المساق.", "This course has no materials with extracted text."));
      let result: BatchState = { total: batches.length, done: 0, requested, drafts: 0, failed: 0, title: "" };
      for (const { material, offset } of batches) {
        if (current.stopped || result.drafts >= requested) break;
        const slots = roundSizes.get(offset) ?? 1;
        const target = Math.min(10, Math.ceil((requested - result.drafts) / slots));
        roundSizes.set(offset, slots - 1);
        result = { ...result, title: material.title };
        setState(result);
        const path = base + "/materials/" + material.id + "/generation";
        try {
          let job: Progress;
          try {
            job = await api<Progress>(path, "POST", { offset, target, cloud_consent: true });
          } catch (failure) {
            if (!(failure instanceof ApiError) || failure.status !== 429) throw failure;
            setState({ ...result, message: t("تم بلوغ حد الطلبات مؤقتًا. تُستأنف المعالجة بعد دقيقة.", "Request limit reached. Processing resumes in one minute.") });
            await pause(60_000);
            if (current.stopped) break;
            job = await api<Progress>(path, "POST", { offset, target, cloud_consent: true });
          }
          while (!terminal.includes(job.status) && !current.stopped) {
            job = await api<Progress>(path + "/" + job.id + "/process", "POST");
            if (!terminal.includes(job.status)) await pause(3000);
          }
          if (current.stopped && !terminal.includes(job.status)) break;
          result = { ...result, drafts: result.drafts + (job.result?.drafts ?? 0),
            failed: result.failed + Number(job.status !== "completed"), message: job.message };
        } catch (failure) {
          result = { ...result, failed: result.failed + 1, message: failure instanceof Error ? failure.message : undefined };
        }
        result = { ...result, done: result.done + 1 };
        setState(result);
      }
      if (!current.stopped) await refresh();
    } catch (failure) {
      if (!current.stopped) setError(failure instanceof Error ? failure.message : t("تعذّر إنشاء خطة التوليد.", "Could not prepare generation."));
    } finally {
      execution.current = null;
      setBusy(false);
    }
  }

  return <section className="materials-panel">
    <h3><Sparkles size={19} />{t("أدوات التوليد للمساق كاملًا", "Generate for the entire course")}</h3>
    <p>{t("يوزّع التوليد على مواد المساق ذات النص المستخرج ويتوقف عند العدد المطلوب. أبقِ الصفحة مفتوحة أثناء المعالجة.", "Generation draws from course materials with extracted text and stops at your requested count. Keep this page open during processing.")}</p>
    <label>{t("عدد الأسئلة المطلوب", "Requested question count")}
      <input type="number" min={1} step={1} value={requested || ""} disabled={busy} onChange={event => setRequested(Number(event.target.value))} />
    </label>
    <label className="check"><input type="checkbox" checked={consent} disabled={busy} onChange={event => setConsent(event.target.checked)} />
      {t("أوافق على إرسال مقتطفات من مواد هذا المساق إلى المزوّد السحابي", "I agree to send excerpts from this course to the configured cloud provider")}</label>
    <div className="actions">
      <button type="button" disabled={busy || !consent || !Number.isSafeInteger(requested) || requested < 1} onClick={() => void generate()}>{t("توليد أسئلة المساق", "Generate course questions")}</button>
      {busy && <button className="secondary" type="button" onClick={() => { if (execution.current) execution.current.stopped = true; }}>{t("إيقاف بعد الدفعة الحالية", "Stop after the current batch")}</button>}
    </div>
    {state && <div role="status">
      <progress max={state.requested} value={state.drafts} aria-label={t("تقدم توليد المساق", "Course generation progress")} />
      <p>{state.done} / {state.total} · {state.title}</p>
      <p>{t("المسودات المحفوظة", "Saved drafts")} {state.drafts} / {state.requested} · {t("الدفعات المتعذّرة", "Failed batches")} {state.failed}</p>
      {state.message && <p>{state.message}</p>}
      {!busy && state.drafts === 0 && <p>{t("لم تُحفظ مسودات في هذه المحاولة.", "This run saved no question drafts.")}</p>}
      {!busy && state.drafts > 0 && state.drafts < state.requested && state.done === state.total && <p>{t("انتهت معالجة المواد قبل بلوغ العدد المطلوب.", "Material processing finished before reaching the requested count.")}</p>}
    </div>}
    {!busy && !!state?.drafts && <button type="button" className="secondary" onClick={review}>{t("مراجعة المسودات واعتمادها", "Review and approve drafts")}</button>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

