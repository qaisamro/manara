import { useEffect, useRef, useState } from "react";
import { api } from "./data";
import "./oral-exam.css";

type Session = {
  enabled: boolean; complete: boolean; position: number; count: number; remaining: number;
  question: { text: string; options: string[] } | null;
};
type Draft = { position: number; transcript: string; queued: boolean; cloudConsent?: boolean };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type SpeechBrowser = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
const english = (text: string) => !/[\u0600-\u06ff]/.test(text);
const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message !== "Failed to fetch" ? error.message : fallback;

export function OralInterview({ base, version, user }: { base: string; version: number; user: number }) {
  const endpoint = base + "/versions/" + version + "/oral";
  const storageKey = "manara-oral:" + user + ":" + endpoint;
  const [session, setSession] = useState<Session>();
  const [draft, setDraft] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [recording, setRecording] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [storageWarning, setStorageWarning] = useState(false);
  const [language, setLanguage] = useState("");
  const [cloudConsent, setCloudConsent] = useState(false);
  const speech = useRef<Recognition | null>(null);
  const cached = useRef<Draft | null>(null);
  const inFlight = useRef(false);
  const deadline = useRef(0);
  const mounted = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const isEnglish = document.documentElement.lang === "en";
  const t = (ar: string, en: string) => isEnglish ? en : ar;

  function saveLocal(value: Draft | null) {
    cached.current = value;
    try {
      if (value) localStorage.setItem(storageKey, JSON.stringify(value));
      else localStorage.removeItem(storageKey);
    } catch {
      if (mounted.current) setStorageWarning(true);
    }
  }

  async function sync(answer?: Draft) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await api<Session>(endpoint, "POST", answer ? {
        position: answer.position, transcript: answer.transcript, cloud_consent: answer.cloudConsent ?? false,
      } : {});
      if (answer?.cloudConsent && answer.transcript.trim() && next.position > answer.position) {
        void api(endpoint + "-grade", "POST", { position: answer.position }).catch(() => {});
      }
      if (!mounted.current) return;
      if (next.complete || !next.enabled || cached.current?.position !== next.position) saveLocal(null);
      deadline.current = Date.now() + next.remaining * 1000;
      setRemaining(next.remaining);
      setDraft(cached.current?.transcript ?? "");
      setSession(next);
    } catch (failure) {
      if (mounted.current) setError(errorText(failure, t("تعذّر الاتصال. إجابتك محفوظة على هذا الجهاز إن كان التخزين متاحًا.", "Connection unavailable. Your answer stays on this device if storage is available.")));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function submit() {
    if (!session?.question || inFlight.current || cached.current?.queued) return;
    const value = { position: session.position, transcript: cached.current?.transcript ?? draft, queued: true, cloudConsent };
    saveLocal(value);
    speech.current?.abort();
    speech.current = null;
    setRecording(false);
    void sync(value);
  }

  useEffect(() => {
    mounted.current = true;
    panel.current?.scrollIntoView({ block: "nearest" });
    try {
      cached.current = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      setDraft(cached.current?.transcript ?? "");
    } catch {
      setStorageWarning(true);
    }
    const reconnect = () => {
      void sync(cached.current?.queued ? cached.current : undefined);
    };
    void sync(cached.current?.queued ? cached.current : undefined);
    window.addEventListener("online", reconnect);
    return () => {
      mounted.current = false;
      window.removeEventListener("online", reconnect);
      speech.current?.abort();
      speech.current = null;
      window.speechSynthesis?.cancel();
    };
  }, [storageKey]);

  function speak() {
    if (!session?.question || muted) return;
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
      setError(t("تشغيل الصوت غير مدعوم على هذا الجهاز. نص السؤال ظاهر.", "This device does not support reading aloud. The question is visible."));
      return;
    }
    speech.current?.stop();
    window.speechSynthesis.cancel();
    const { text, options } = session.question;
    const utterance = new SpeechSynthesisUtterance([text, ...options].join(". "));
    utterance.lang = english(text) ? "en-US" : "ar";
    const voices = window.speechSynthesis.getVoices().filter(voice => voice.lang.startsWith(utterance.lang.slice(0, 2)));
    utterance.voice = voices.find(voice => voice.localService) ?? voices[0] ?? null;
    utterance.onerror = ({ error: reason }) => {
      if (reason !== "interrupted" && reason !== "canceled") setError(t("تعذّر تشغيل السؤال صوتيًا. يمكنك إعادة التشغيل أو قراءة السؤال.", "Reading aloud failed. Replay or read the question on screen."));
    };
    window.speechSynthesis.speak(utterance);
  }

  useEffect(() => {
    if (session?.question) speak();
    return () => window.speechSynthesis?.cancel();
  }, [session?.position, session?.enabled]);

  useEffect(() => {
    if (!session?.question || busy || cached.current?.queued) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) submit();
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [session, busy]);

  function startMic() {
    if (!session?.question || cached.current?.queued) return;
    const browser = window as SpeechBrowser;
    const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Engine) {
      setError(t("التعرّف على الكلام غير متاح في هذا المتصفح. استخدم متصفحاً يدعمه مثل Chrome.", "Speech recognition is unavailable in this browser. Use a browser that supports it, such as Chrome."));
      return;
    }
    window.speechSynthesis?.cancel();
    const engine = new Engine();
    const prefix = (cached.current?.transcript ?? "").trim();
    engine.lang = language || (english(session.question.text) ? "en-US" : "ar");
    engine.continuous = true;
    engine.interimResults = true;
    engine.onresult = ({ results }) => {
      if (speech.current !== engine || !mounted.current || cached.current?.queued) return;
      const transcript = [prefix, ...Array.from(results, result => result[0].transcript)].filter(Boolean).join(" ").slice(0, 4000);
      setDraft(transcript);
      saveLocal({ position: session.position, transcript, queued: false });
    };
    engine.onerror = ({ error: reason }) => {
      if (speech.current !== engine || reason === "aborted") return;
      setError(reason === "not-allowed"
        ? t("لم تمنح إذن الميكروفون. اسمح به ثم أعد المحاولة.", "Microphone permission was denied. Allow it and retry.")
        : t("تعذّر التعرّف على الصوت. أعد تشغيل الميكروفون والمحاولة.", "Speech recognition failed. Restart the microphone and try again."));
    };
    engine.onend = () => {
      if (speech.current === engine) {
        speech.current = null;
        setRecording(false);
      }
    };
    try {
      setError("");
      speech.current = engine;
      engine.start();
      setRecording(true);
    } catch {
      speech.current = null;
      setError(t("تعذّر تشغيل الميكروفون.", "Could not start the microphone."));
    }
  }

  if (session?.enabled === false) return null;
  return <section ref={panel} className="card oral-interview" dir={isEnglish ? "ltr" : "rtl"}>
    <h2>{t("المقابلة الشفوية", "Oral interview")}</h2>
    {storageWarning && <p role="alert">{t("التخزين المحلي غير متاح. أبقِ الصفحة مفتوحة حتى تتم المزامنة.", "Local storage is unavailable. Keep this page open until sync completes.")}</p>}
    {error && <p role="alert">{error}</p>}
    {error && (!session || cached.current?.queued) && <button type="button" onClick={() => void sync(cached.current?.queued ? cached.current : undefined)}>{t("إعادة المحاولة", "Retry")}</button>}
    {!session && !error && <p role="status">{t("جارٍ فتح المقابلة…", "Opening the interview…")}</p>}
    {session?.complete && <p role="status">{t("تم تسليم المقابلة الشفوية للمراجعة.", "Oral interview submitted for review.")}</p>}
    {session?.question && <>
      <div className="oral-progress">
        <span>{t("السؤال", "Question")} {session.position + 1} / {session.count}</span>
        <strong role="timer">{remaining} {t("ثانية", "seconds")}</strong>
      </div>
      <progress value={session.position} max={session.count} aria-label={t("تقدم المقابلة", "Interview progress")} />
      <h3 dir="auto">{session.question.text}</h3>
      {!!session.question.options.length && <ul>{session.question.options.map((option, index) => <li key={index} dir="auto">{option}</li>)}</ul>}
      <div className="actions">
        <button type="button" className="secondary" disabled={muted} onClick={speak}>{t("تشغيل السؤال", "Play question")}</button>
        <button type="button" className="secondary" aria-pressed={muted} onClick={() => { window.speechSynthesis?.cancel(); setMuted(!muted); }}>{muted ? t("إلغاء الكتم", "Unmute") : t("كتم الصوت", "Mute")}</button>
        <button type="button" disabled={busy || cached.current?.queued} onClick={recording ? () => speech.current?.stop() : startMic}>{recording ? t("إيقاف الميكروفون", "Stop microphone") : t("تشغيل الميكروفون", "Start microphone")}</button>
        <select value={language} onChange={event => setLanguage(event.target.value)} disabled={recording} aria-label={t("لغة الإجابة الصوتية", "Speech language")}>
          <option value="">{t("لغة السؤال", "Question language")}</option><option value="ar">العربية</option><option value="en-US">English</option>
        </select>
      </div>
      <p>{t("عند تشغيل الميكروفون قد يستخدم المتصفح خدمة للتعرّف على الكلام. يُكتب النص تلقائياً من صوتك فقط، ولا يمكن الكتابة فيه أو تعديله، ويحفظ MANARA النص فقط.", "The browser may use a speech service when you start the microphone. The transcript is generated from your voice only and cannot be typed into or edited; MANARA stores only the text.")}</p>
      <label>{t("ما سمعته من إجابتك", "What was heard from your answer")}
        <output
          className={"oral-transcript" + (draft ? "" : " is-empty")}
          dir="auto"
          aria-live="polite"
        >
          {draft || t("ما إن تتكلم حتى يظهر هنا ما يسمعه الميكروفون. لا يمكن تعديل هذا النص يدوياً.", "As you speak, the microphone’s transcript appears here. This text cannot be edited manually.")}
        </output>
      </label>
      <label><input type="checkbox" checked={cloudConsent} disabled={busy || cached.current?.queued}
        onChange={event => setCloudConsent(event.target.checked)} /> {t("أوافق على استخدام مزوّد سحابي لتقييم نص إجاباتي في هذه المقابلة", "Allow a cloud provider to grade my transcripts in this interview")}</label>
      <button type="button" disabled={busy || recording || cached.current?.queued} onClick={submit}>{t("إنهاء الإجابة", "Finish answer")}</button>
      {cached.current?.queued && <p role="status">{t("إجابتك جاهزة للمزامنة.", "Your answer is queued for sync.")}</p>}
    </>}
  </section>;
}

const kinds = [["open", "إنشائي", "Open"], ["mcq", "اختيار من متعدد", "Multiple choice"], ["true_false", "صح وخطأ", "True or false"]];
const levels = [["فهم", "سهل", "Easy"], ["تطبيق", "متوسط", "Medium"], ["تحليل", "صعب", "Hard"]];
export type OralSettings = { enabled: boolean; count: number; seconds: number; points: number; level: string; kinds: string[] };
type Report = {
  id: number; name: string; total: number | null; maximum: number; correct: number; partial: number; wrong: number;
  pending: number; seconds: number; complete: boolean;
  responses: { id: number; text: string; transcript: string; seconds: number; score: number | null; points: number | null; maximum: number; late: boolean; feedback: string | null }[];
};
export const oralDefaults: OralSettings = { enabled: false, count: 5, seconds: 60, points: 10, level: "فهم", kinds: ["open"] };

export function OralSettingsFields({ settings, setSettings }: { settings: OralSettings; setSettings: (settings: OralSettings) => void }) {
  const t = (ar: string, en: string) => document.documentElement.lang === "en" ? en : ar;
  return <>
      <label><input type="checkbox" checked={settings.enabled} onChange={event => setSettings({ ...settings, enabled: event.target.checked })} /> {t("تفعيل المقابلة الشفوية", "Enable oral interview")}</label>
      <p>{t("اضبط المقابلة قبل تشغيل الاختبار التحريري. تُسحب الأسئلة من بنك هذا المساق حسب الإعدادات.", "Configure the interview before starting the written exam. Questions come from this course’s approved bank.")}</p>
      {settings.enabled && <><div className="oral-settings-grid">
        {([["count", 1, 20, "عدد الأسئلة", "Question count"], ["seconds", 15, 600, "الثواني لكل سؤال", "Seconds per question"], ["points", 1, 100, "العلامة الإجمالية", "Total points"]] as const).map(([key, min, max, ar, en]) =>
          <label key={key}>{t(ar, en)}<input type="number" required min={min} max={max} value={settings[key]} onChange={event => setSettings({ ...settings, [key]: Number(event.target.value) })} /></label>)}
        <label>{t("الصعوبة", "Difficulty")}<select value={settings.level} onChange={event => setSettings({ ...settings, level: event.target.value })}>
          {levels.map(([value, ar, en]) => <option key={value} value={value}>{t(ar, en)}</option>)}
        </select></label>
      </div>
      <fieldset><legend>{t("أنواع الأسئلة", "Question types")}</legend>
        {kinds.map(([value, ar, en]) => <label key={value}><input type="checkbox" checked={settings.kinds.includes(value)} onChange={event => setSettings({ ...settings, kinds: event.target.checked ? [...settings.kinds, value] : settings.kinds.filter(kind => kind !== value) })} /> {t(ar, en)}</label>)}
      </fieldset></>}
  </>;
}

export function OralTeacher({ base, exam, mode }: { base: string; exam: number; mode: "settings" | "report" }) {
  const root = base + "/exams/" + exam;
  const [settings, setSettings] = useState<OralSettings>();
  const [report, setReport] = useState<Report[]>([]);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const isEnglish = document.documentElement.lang === "en";
  const t = (ar: string, en: string) => isEnglish ? en : ar;
  const loadReport = async () => setReport(await api<Report[]>(root + "/oral-report"));
  const action = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    setSaved(false);
    try { await fn(); }
    catch (failure) { setError(errorText(failure, t("تعذّر الاتصال.", "Connection unavailable."))); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    void action(mode === "report" ? loadReport : async () => {
      const response = await api<{ settings: OralSettings | null }>(root + "/oral-settings");
      setSettings(response.settings ?? oralDefaults);
    });
  }, [root, mode]);

  return <section className="card oral-interview" dir={isEnglish ? "ltr" : "rtl"}>
    <h2>{mode === "settings" ? t("إعدادات المقابلة الشفوية", "Oral interview settings") : t("تقرير المقابلات الشفوية", "Oral interview report")}</h2>
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">{t("تم الحفظ.", "Saved.")}</p>}
    {mode === "settings" && settings && <form onSubmit={event => {
      event.preventDefault();
      void action(async () => { await api(root + "/oral-settings", "PATCH", settings); setSaved(true); });
    }}>
      <OralSettingsFields settings={settings} setSettings={setSettings} />
      <button disabled={busy || !settings.kinds.length}>{t("حفظ الإعدادات", "Save settings")}</button>
    </form>}
    {mode === "report" && <>
      <button type="button" className="secondary" disabled={busy} onClick={() => void action(loadReport)}>{t("تحديث التقرير", "Refresh report")}</button>
      {!report.length && !busy && !error && <p>{t("لا توجد مقابلات لهذا الاختبار بعد.", "There are no interviews for this exam yet.")}</p>}
      {report.map(row => <details key={row.id}>
        <summary>{row.name} · {row.total ?? t("قيد المراجعة", "Pending review")} / {row.maximum}</summary>
        <p>{t("صحيحة", "Correct")} {row.correct} · {t("جزئية", "Partial")} {row.partial} · {t("خاطئة", "Incorrect")} {row.wrong} · {t("بانتظار التقييم", "Ungraded")} {row.pending} · {row.seconds} {t("ثانية", "seconds")}</p>
        {!row.complete && <p>{t("المقابلة مستمرة.", "Interview in progress.")}</p>}
        {row.responses.map(response => <form key={response.id + ":" + response.score} onSubmit={event => {
          event.preventDefault();
          const score = Number(new FormData(event.currentTarget).get("score"));
          void action(async () => { await api(root + "/oral-report/" + response.id, "PATCH", { score }); await loadReport(); setSaved(true); });
        }}>
          <h3 dir="auto">{response.text}</h3>
          <p dir="auto">{response.transcript || t("بلا إجابة", "No answer")}</p>
          <p>{response.points ?? "—"} / {response.maximum} · {response.seconds} {t("ثانية", "seconds")}</p>
          {response.late && <p>{t("وصلت الإجابة بعد الوقت وتحتاج إلى مراجعة يدوية.", "This answer arrived after the deadline and requires manual review.")}</p>}
          {response.feedback && <p dir="auto">{response.feedback}</p>}
          <div className="actions"><label>{t("نسبة الدرجة (%)", "Grade (%)")} <input required name="score" type="number" min="0" max="100" defaultValue={response.score ?? ""} /></label>
          <button disabled={busy}>{t("حفظ التقييم اليدوي", "Save manual grade")}</button></div>
        </form>)}
      </details>)}
    </>}
  </section>;
}
