import { BankExamForm } from "./exam-builder";
import { OralInterview, OralTeacher } from "./oral-exam";
import { ExamReviewPanel } from "./exam-review";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  api,
  type CourseData,
  type ExamListing,
  type Attempt,
} from "./data";
import {
  EXAM_EXIT_MESSAGE,
  EXAM_FORCE_EXIT_EVENT,
  announceExamExit,
  isExamLocked,
  lockExam,
  unlockExam,
} from "./examLock";
type Run = (work: () => Promise<void>) => void;
type Analytics = {
  jaccard: number;
  shared: number;
  versions: {
    id: number;
    ids: number[];
    matrix: Record<string, Record<string, number>>;
    coverage: number;
    deviation: number;
  }[];
  pairs: { a: number; b: number; jaccard: number; shared: number }[];
};
const pct = (n: number) =>
  new Intl.NumberFormat("ar", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(n);
const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
const localInput = (timestamp: number) => {
  const d = new Date(timestamp * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const showWhen = (timestamp: number) =>
  new Date(timestamp * 1000).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" });

export function Exams({
  staff,
  user,
  online,
  data,
  run,
  refresh,
  base,
}: {
  staff: boolean;
  user: { id: number; role: string };
  online: boolean;
  data: CourseData;
  run: Run;
  refresh: () => Promise<void>;
  base: string;
}) {
  const [analytics, setAnalytics] = useState<Analytics>();
  const [attempt, setAttempt] = useState<Attempt>();
  const [version, setVersion] = useState(0);
  const [oralVersion, setOralVersion] = useState(0);
  const [reviewExam, setReviewExam] = useState(0);
  const [oralTeacher, setOralTeacher] = useState<{ exam: number; mode: "settings" | "report" }>();
  const [editing, setEditing] = useState<Record<number, string>>({});
  const [remaining, setRemaining] = useState(0);
  const [questionLeft, setQuestionLeft] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [forced, setForced] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [follow, setFollow] = useState<
    Record<string, { questions: string[]; quote: string; page: number }>
  >({});
  const [manage, setManage] = useState<
    {
      id: number;
      user_id: number;
      submitted: number | null;
      released: boolean;
      open: { id: number; text: string; answer: string; points: number }[];
      points: number;
    }[]
  >([]);
  const versionRef = useRef(0);
  const attemptRef = useRef<Attempt | undefined>(undefined);
  const editingRef = useRef<Record<number, string>>({});
  const submittingRef = useRef(false);
  const saveTimerRef = useRef<number | undefined>(undefined);
  const deadlineRef = useRef(0);
  const timerPollRef = useRef<number | undefined>(undefined);
  type TimerStatus = {
    is_active: boolean;
    started_at: number | null;
    scheduled_start_at: number | null;
    minutes: number;
    remaining_seconds: number;
    server_time: number;
    students: {
      student_id: number;
      deadline: number;
      submitted: number | null;
      extended_minutes: number;
    }[];
  };
  const [timerStates, setTimerStates] = useState<Record<number, TimerStatus>>({});
  const [studentExams, setStudentExams] = useState<ExamListing[]>(data.exams);
  const [extendMinutes, setExtendMinutes] = useState("");
  const [extendStudentId, setExtendStudentId] = useState("");
  const [scheduleAt, setScheduleAt] = useState<Record<number, string>>({});
  // manual exam builder (Google Forms-like)
  const [manualTitle, setManualTitle] = useState("");
  const [manualMinutes, setManualMinutes] = useState(30);
  const recipientLimit = Math.min(data.exam_recipient_count ?? 100, 100);
  const [manualStudents, setManualStudents] = useState(() => Math.min(5, recipientLimit));
  const [manualStartAt, setManualStartAt] = useState("");
  const [manualSendNow, setManualSendNow] = useState(false);
  const [manualQuestions, setManualQuestions] = useState<{ text: string; kind: string; options: string[]; answer: string; points: number; seconds: number }[]>([]);
  const [qText, setQText] = useState("");
  const [qKind, setQKind] = useState("mcq");
  const [qOptions, setQOptions] = useState("");
  const [qAnswer, setQAnswer] = useState("");
  const [qPoints, setQPoints] = useState(2);
  const [qSeconds, setQSeconds] = useState(30);
  const [manualQuestionError, setManualQuestionError] = useState("");
  const topics = Array.from(
    new Set(
      data.questions.filter((q) => q.status === "approved").map((q) => q.topic),
    ),
  );
  const levels = ["فهم", "تطبيق", "تحليل"];
  const active = !!attempt && !attempt.submitted && !forced;
  const resultScore = studentExams.find(exam => exam.id === version)?.score ?? attempt?.score;
  const questions = attempt?.questions ?? [];
  const current = questions[Math.min(activeIndex, Math.max(0, questions.length - 1))];
  const timed = (current?.seconds ?? 0) > 0;

  const answersPayload = () => ({
    answers: Object.fromEntries(
      Object.entries(editingRef.current).map(([id, value]) => [
        id,
        value.trim() ? value : null,
      ]),
    ),
  });
  const persist = async (changes: object) => {
    const id = versionRef.current;
    const next = await api<Attempt>(
      base + "/versions/" + id + "/attempt",
      "POST",
      changes,
    );
    if (id !== versionRef.current || (attemptRef.current?.submitted && !next.submitted)) return next;
    attemptRef.current = next;
    setAttempt((prev) => (prev ? { ...prev, ...next } : next));
    if (next.submitted) {
      editingRef.current = {};
      setEditing({});
      setStudentExams(previous => previous.map(exam => exam.id === id ? {
        ...exam, submitted: true, is_active: false, score: next.score, oral_ready: next.oral_ready,
      } : exam));
    }
    if (next.oral_ready) setOralVersion(id);
    return next;
  };
  const call = async (id: number, changes: object = {}) => {
    const next = await api<Attempt>(
      base + "/versions/" + id + "/attempt",
      "POST",
      changes,
    );
    attemptRef.current = next;
    versionRef.current = id;
    setVersion(id);
    editingRef.current = { ...next.answers };
    setEditing(editingRef.current);
    setAttempt(next);
    setOralVersion(next.oral_ready ? id : 0);
    setRemaining(Math.max(0, next.deadline - next.server_time));
    setForced(false);
    setActiveIndex(0);
    return next;
  };
  const queueSave = (id: number, value: string) => {
    editingRef.current = { ...editingRef.current, [id]: value };
    setEditing(editingRef.current);
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persist({ question_id: id, answer: value.trim() ? value : null }).catch(
        () => {},
      );
    }, 350);
  };
  const finish = async (mode: "manual" | "timeout" | "exit" | "unload") => {
    if (submittingRef.current) return;
    setConfirmSubmit(false);
    submittingRef.current = true;
    const changes = { submit: true, ...answersPayload() };
    try {
      if (mode === "unload") {
        await api(base + "/versions/" + versionRef.current + "/attempt", "POST", changes, true);
      } else {
        await persist(changes);
      }
    } catch {
      // حتى لو تعذّر الإرسال نُظهر للمستخدم أن الاختبار أُغلق.
    }
    unlockExam();
    if (mode === "exit" || mode === "unload") {
      setForced(true);
      announceExamExit();
    }
    submittingRef.current = false;
  };

  useEffect(() => {
    if (!active) {
      setConfirmSubmit(false);
      unlockExam();
      return;
    }
    lockExam();
    setActiveIndex(0);
    const per = attemptRef.current?.seconds_per_question ?? 0;
    deadlineRef.current = Date.now() + per * 1000;
    setQuestionLeft(per);
    const onExit = () => { void finish("exit"); };
    const onVisibility = () => { if (document.hidden) onExit(); };
    const onUnload = () => { void finish("unload"); };
    const onHash = () => {
      if (!isExamLocked()) return;
      history.replaceState(null, "", location.pathname + location.search + "#exams");
      onExit();
    };
    const block = (event: Event) => event.preventDefault();
    document.addEventListener("visibilitychange", onVisibility);
    for (const type of ["copy", "cut", "paste", "contextmenu", "selectstart", "dragstart", "drop"])
      document.addEventListener(type, block, true);
    window.addEventListener("blur", onExit);
    window.addEventListener("pagehide", onUnload);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("hashchange", onHash);
    window.addEventListener(EXAM_FORCE_EXIT_EVENT, onExit);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      for (const type of ["copy", "cut", "paste", "contextmenu", "selectstart", "dragstart", "drop"])
        document.removeEventListener(type, block, true);
      window.removeEventListener("blur", onExit);
      window.removeEventListener("pagehide", onUnload);
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(EXAM_FORCE_EXIT_EVENT, onExit);
      window.clearTimeout(saveTimerRef.current);
      unlockExam();
    };
  }, [active, version]);

  useEffect(() => {
    if (!active) return;
    const list = attemptRef.current?.questions ?? [];
    if (!list.length) return;
    const currentQ = list[activeIndex];
    const per = currentQ?.seconds ?? 0;
    if (!per) {
      setQuestionLeft(0);
      return;
    }
    deadlineRef.current = Date.now() + per * 1000;
    setQuestionLeft(per);
    const interval = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
      setQuestionLeft(left);
      if (left > 0) return;
      window.clearInterval(interval);
      const answered = list[activeIndex];
      if (!answered) return;
      const next = activeIndex + 1;
      if (next >= list.length) {
        void finish("timeout");
        return;
      }
      const value = editingRef.current[answered.id] ?? "";
      persist({ question_id: answered.id, answer: value.trim() ? value : null }).catch(() => {});
      setActiveIndex(next);
    }, 250);
    return () => window.clearInterval(interval);
  }, [active, activeIndex]);

  useEffect(() => {
    if (!active || !attemptRef.current) return;
    const source = attemptRef.current;
    const stop = Date.now() + 1000 * (source.deadline - source.server_time);
    const interval = window.setInterval(() => {
      const seconds = Math.max(0, Math.ceil((stop - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) {
        window.clearInterval(interval);
        void finish("timeout");
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [active, version]);

  useEffect(() => {
    if (!staff) return;
    const interval = window.setInterval(async () => {
      const next: Record<number, TimerStatus> = {};
      for (const e of data.exams) {
        try {
          const s = await api<TimerStatus>(base + "/exams/" + e.id + "/timer");
          next[e.id] = s;
        } catch {
          next[e.id] = { is_active: false, started_at: null, scheduled_start_at: null, minutes: 0, remaining_seconds: 0, server_time: Date.now() / 1000, students: [] };
        }
      }
      setTimerStates(next);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [staff, data.exams, base]);

  useEffect(() => {
    if (staff || active) return;
    let stopped = false;
    let timer: number;
    const poll = async () => {
      try {
        const exams = await refreshAvailability();
        void exams;
      } catch {
        // Keep the last known availability until the next successful refresh.
      } finally {
        if (!stopped) timer = window.setTimeout(poll, 5000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [staff, active, base]);

  const refreshTimer = async (id: number) => {
    try {
      const s = await api<TimerStatus>(base + "/exams/" + id + "/timer");
      setTimerStates((old) => ({ ...old, [id]: s }));
    } catch {}
  };
  const refreshAvailability = async () => {
    const exams = await api<ExamListing[]>(base + "/exams/availability");
    setStudentExams(exams);
    setReviewExam((id) =>
      id && !exams.some((exam) => exam.id === id && exam.review_available)
        ? 0
        : id,
    );
    return exams;
  };

  return (
    <>
      <h1 data-guide-target="exams-title">{staff ? "إدارة الاختبارات" : "اختباراتي"}</h1>
      {staff && (
        <section className="card">
          <h2>خطوات إنشاء اختبار</h2>
          <ol style={{ margin: 0, paddingInlineStart: "1.2rem", lineHeight: 1.9 }}>
            <li>أضف مادة في «المواد التعليمية» واستخرج المقاطع.</li>
            <li>اعتمد أسئلة البنك، أو ولّد مسودات من مواد المساق وراجعها.</li>
            <li>حدّد أنواع الأسئلة وأعدادها والصعوبة والوقت والعلامة.</li>
            <li>عاين النموذج ثم أكّد الإرسال لتبدأ المهلة للطلاب.</li>
            <li>بعد انتهاء الوقت أو «إيقاف العداد»، راجع النتائج.</li>
          </ol>
        </section>
      )}
      {staff && (
        <BankExamForm data={data} base={base} run={run} refresh={refresh} allowOral={user.role === "teacher"} onSent={async (id) => {
          await refresh();
          await refreshTimer(id);
          setAnalytics(await api<Analytics>(base + "/exams/" + id + "/analytics"));
        }} />
      )}
      {staff && (
        <section className="card">
          <h2>إنشاء اختبار يدوي (مثل Google Forms)</h2>
          <div className="fields">
            <label>
              عنوان الاختبار
              <input value={manualTitle} onChange={(e) => setManualTitle(e.target.value)} placeholder="مثال: اختبار SQL" />
            </label>
            <label>
              المدة (دقائق)
              <input type="number" min="1" max="180" value={manualMinutes} onChange={(e) => setManualMinutes(Number(e.target.value))} />
            </label>
            <label>
              عدد الطلاب
              <input type="number" min="1" max={Math.max(1, recipientLimit)} value={manualStudents} onChange={(e) => setManualStudents(Number(e.target.value))} disabled={!recipientLimit} />
            </label>
            <label>
              بدء العداد بتاريخ ووقت (اختياري)
              <input
                type="datetime-local"
                value={manualStartAt}
                onChange={(e) => setManualStartAt(e.target.value)}
              />
            </label>
          </div>
          {!recipientLimit && <p role="status">يمكنك إضافة الأسئلة هنا. يلزم تسجيل طلاب في المساق لحفظ الاختبار وتوزيعه.</p>}

          <div className="admin-form" style={{ marginTop: "0.8rem" }}>
            <h3>إضافة سؤال</h3>
            {manualQuestionError && <p role="alert">{manualQuestionError}</p>}
            <label>
              نوع السؤال
              <select value={qKind} onChange={(e) => setQKind(e.target.value)}>
                <option value="open">إنشاءي (essay)</option>
                <option value="mcq">ضع دائرة (اختيار من متعدد)</option>
                <option value="true_false">صح وخطأ</option>
              </select>
            </label>
            <label>
              نص السؤال
              <textarea value={qText} onChange={(e) => setQText(e.target.value)} rows={2} placeholder="اكتب السؤال هنا" />
            </label>
            {qKind === "mcq" && (
              <label>
                الخيارات (كل خيار في سطر)
                <textarea value={qOptions} onChange={(e) => setQOptions(e.target.value)} rows={3} placeholder={"خيار 1\nخيار 2\nخيار 3"} />
              </label>
            )}
            <div className="fields">
              <label>
                الإجابة الصحيحة
                <input value={qAnswer} onChange={(e) => setQAnswer(e.target.value)} placeholder={qKind === "true_false" ? "صح أو خطأ" : "الخيار الصحيح"} />
              </label>
              <label>
                درجة السؤال
                <input type="number" min="1" max="100" value={qPoints} onChange={(e) => setQPoints(Number(e.target.value))} />
              </label>
              <label>
                وقت السؤال (ثانية)
                <input type="number" min="1" max="300" value={qSeconds} onChange={(e) => setQSeconds(Number(e.target.value))} />
              </label>
            </div>
            <button
              type="button"
              className="admin-primary"
              onClick={() => {
                if (!qText.trim()) {
                  setManualQuestionError("اكتب نص السؤال قبل إضافته.");
                  return;
                }
                const options = qKind === "true_false"
                  ? ["صح", "خطأ"]
                  : qKind === "mcq"
                    ? qOptions.split("\n").map((s) => s.trim()).filter(Boolean)
                    : [];
                if (qKind === "mcq" && new Set(options).size < 2) {
                  setManualQuestionError("أدخل خيارين مختلفين على الأقل، كل خيار في سطر.");
                  return;
                }
                if (qKind !== "open" && !options.includes(qAnswer.trim())) {
                  setManualQuestionError("اكتب الإجابة الصحيحة كما تظهر في الخيارات.");
                  return;
                }
                if (!Number.isInteger(qPoints) || qPoints < 1 || qPoints > 100 || !Number.isInteger(qSeconds) || qSeconds < 1 || qSeconds > 300) {
                  setManualQuestionError("أدخل درجة بين 1 و100 ووقتًا بين ثانية و300 ثانية.");
                  return;
                }
                setManualQuestionError("");
                setManualQuestions((prev) => [
                  ...prev,
                  { text: qText.trim(), kind: qKind, options, answer: qAnswer.trim(), points: qPoints, seconds: qSeconds },
                ]);
                setQText("");
                setQOptions("");
                setQAnswer("");
              }}
            >
              + إضافة السؤال
            </button>
          </div>

          {manualQuestions.length > 0 && (
            <section style={{ marginTop: "1rem" }}>
              <h3>الأسئلة ({manualQuestions.length})</h3>
              {manualQuestions.map((q, i) => (
                <div className="card row" key={i}>
                  <div>
                    <strong>{i + 1}. {q.text}</strong>
                    <small>
                      {q.kind === "open" ? "إنشاءي" : q.kind === "true_false" ? "صح/خطأ" : "ضع دائرة"} · درجة {q.points} · {q.seconds}ث
                      {q.kind === "mcq" && " · " + q.options.join("، ")}
                    </small>
                  </div>
                  <button
                    className="admin-btn admin-btn-delete"
                    onClick={() => setManualQuestions((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    حذف
                  </button>
                </div>
              ))}
              <button
                className="admin-primary"
                style={{ marginTop: "0.8rem" }}
                disabled={manualStudents < 1 || manualStudents > recipientLimit || !Number.isInteger(manualStudents)}
                onClick={() =>
                  run(async () => {
                    if (!manualTitle.trim() || manualQuestions.length === 0) return;
                    const startAt = manualStartAt
                      ? Math.floor(new Date(manualStartAt).getTime() / 1000)
                      : 0;
                    if (manualStartAt && (!Number.isFinite(startAt) || startAt <= Date.now() / 1000)) {
                      throw new Error("اختر وقت بدء مستقبلياً للعداد.");
                    }
                    await api<{ id: number }>(base + "/exams", "POST", {
                      title: manualTitle,
                      minutes: manualMinutes,
                      points: manualQuestions[0]?.points ?? 2,
                      seconds_per_question: manualQuestions[0]?.seconds ?? 30,
                      question_timing: {
                        open: { seconds: manualQuestions.find((q) => q.kind === "open")?.seconds ?? 30, points: manualQuestions.find((q) => q.kind === "open")?.points ?? 2 },
                        mcq: { seconds: manualQuestions.find((q) => q.kind === "mcq")?.seconds ?? 30, points: manualQuestions.find((q) => q.kind === "mcq")?.points ?? 2 },
                        true_false: { seconds: manualQuestions.find((q) => q.kind === "true_false")?.seconds ?? 30, points: manualQuestions.find((q) => q.kind === "true_false")?.points ?? 2 },
                      },
                      students: manualStudents,
                      questions: manualQuestions,
                      ...(startAt ? { start_at: startAt } : manualSendNow ? { send_now: true } : {}),
                    });
                    setManualTitle("");
                    setManualQuestions([]);
                    setManualStartAt("");
                    setManualSendNow(false);
                    await refresh();
                  })
                }
              >
                {manualStartAt
                  ? "حفظ وجدولة البدء"
                  : manualSendNow
                    ? "حفظ وتشغيل العداد"
                    : "حفظ الاختبار"}
              </button>
              <label className="manual-send-now">
                <input
                  type="checkbox"
                  checked={manualSendNow}
                  disabled={!!manualStartAt}
                  onChange={(e) => setManualSendNow(e.target.checked)}
                />
                بدء العداد فور الحفظ (أو اترك التاريخ أعلاه لتحدده أنت لاحقاً)
              </label>
            </section>
          )}
        </section>
      )}

      {staff && (
        <details className="card">
          <summary><strong>إنشاء تلقائي من bank الأسئلة (متقدم)</strong></summary>
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const counts = Object.fromEntries(
              topics.map((t, i) => [
                t,
                Object.fromEntries(
                  levels.map((l, j) => [l, Number(f.get(i + "-" + j))]),
                ),
              ]),
            );
            run(async () => {
              const timing: Record<string, { seconds: number; points: number }> = {};
              const types = [
                ["open", "sec_open", "pts_open"],
                ["mcq", "sec_mcq", "pts_mcq"],
                ["true_false", "sec_tf", "pts_tf"],
              ] as const;
              for (const [kind, secField, ptsField] of types) {
                const s = f.get(secField);
                const p = f.get(ptsField);
                if (s || p) {
                  timing[kind] = {
                    seconds: Number(s || f.get("seconds_per_question")),
                    points: Number(p || f.get("points")),
                  };
                }
              }
              const result = await api<{ id: number }>(
                base + "/exams",
                "POST",
                {
                  title: f.get("title"),
                  minutes: Number(f.get("minutes")),
                  seconds_per_question: Number(f.get("seconds_per_question")),
                  points: Number(f.get("points")),
                  ...(Object.keys(timing).length ? { question_timing: timing } : {}),
                  students: Number(f.get("students")),
                  counts,
                },
              );
              await refresh();
              setAnalytics(
                await api<Analytics>(
                  base + "/exams/" + result.id + "/analytics",
                ),
              );
            });
          }}
        >
          <h2>إنشاء نسخ امتحانية (تقليدي)</h2>
          <div className="fields">
            <label>
              عنوان الاختبار
              <input required name="title" placeholder="مثال: اختبار SQL" />
            </label>
          </div>
          <div className="fields">
            <label>
              المدة الكلية (بالدقائق)
              <input name="minutes" type="number" min="1" max="180" required defaultValue={30} />
            </label>
            <label>
              وقت كل سؤال (افتراضي، بالثانية)
              <input name="seconds_per_question" type="number" min="1" max="300" required defaultValue={30} />
            </label>
            <label>
              درجة كل سؤال (افتراضي)
              <input name="points" type="number" min="1" max="100" required defaultValue={2} />
            </label>
            <label>
              عدد الطلاب
              <input name="students" type="number" min="1" max={Math.max(1, recipientLimit)} required defaultValue={Math.min(5, recipientLimit)} disabled={!recipientLimit} />
            </label>
          </div>
          <details>
            <summary>إعدادات حسب نوع السؤال (اختياري — تجاوز الافتراضي)</summary>
            <div className="fields">
              <label>إنشاءي — ثانية <input name="sec_open" type="number" min="1" max="300" placeholder="30" /></label>
              <label>إنشاءي — درجة <input name="pts_open" type="number" min="1" max="100" placeholder="2" /></label>
              <label>ضع دائرة — ثانية <input name="sec_mcq" type="number" min="1" max="300" placeholder="30" /></label>
              <label>ضع دائرة — درجة <input name="pts_mcq" type="number" min="1" max="100" placeholder="2" /></label>
              <label>صح/خطأ — ثانية <input name="sec_tf" type="number" min="1" max="300" placeholder="30" /></label>
              <label>صح/خطأ — درجة <input name="pts_tf" type="number" min="1" max="100" placeholder="2" /></label>
            </div>
          </details>
          <p className="exam-lock__hint">
            انواع الأسئلة المدعومة: إنشائي (textarea) + ضع دائرة (radio) + صح وخطأ (radio).
            "وقت كل سؤال" و "درجة كل سؤال" يظهران بجانب كل سؤال أثناء الاختبار.
          </p>
          {topics.map((t, i) => (
            <fieldset key={t}>
              <legend>{t}</legend>
              <div className="fields">
                {levels.map((l, j) => (
                  <label key={l}>
                    {l}
                    <input
                      type="number"
                      name={i + "-" + j}
                      min="0"
                      max="50"
                      defaultValue={0}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <button disabled={!topics.length || !recipientLimit}>إنشاء النسخ</button>
        </form>
        </details>
      )}
      {(staff ? data.exams : studentExams).map((e) => (
        <div className="card row" key={e.id} data-guide-target={staff ? "exam-reports" : "exam-results"}>
          <strong>{e.title}</strong>
          <div className="actions">
            {user.role === "teacher" && <button type="button" className="secondary" onClick={() => setReviewExam(e.id)}>إتاحة مراجعة الاختبار</button>}
            {!staff && e.review_available && <button type="button" className="secondary" disabled={!online} onClick={() => setReviewExam(e.id)}>مراجعة الاختبار</button>}
            {user.role === "teacher" && <>
              <button type="button" className="secondary" onClick={() => setOralTeacher({ exam: e.id, mode: "settings" })}>
                {document.documentElement.lang === "en" ? "Oral settings" : "إعدادات المقابلة الشفوية"}
              </button>
              <button type="button" className="secondary" onClick={() => setOralTeacher({ exam: e.id, mode: "report" })}>
                {document.documentElement.lang === "en" ? "Oral interview report" : "تقرير المقابلات الشفوية"}
              </button>
            </>}
            {!staff && e.oral_ready && <button type="button" className="secondary" onClick={() => setOralVersion(e.id)}>
              {document.documentElement.lang === "en" ? "Open oral interview" : "فتح المقابلة الشفوية"}
            </button>}
            {staff ? (
              <>
                <span className="timer-pill" title="حالة العداد">
                  {timerStates[e.id]?.is_active
                    ? "عامل"
                    : timerStates[e.id]?.scheduled_start_at
                      ? "مجدول"
                      : "متوقف"}
                  ·{" "}
                  {timerStates[e.id]?.is_active
                    ? clock(timerStates[e.id]!.remaining_seconds)
                    : timerStates[e.id]?.scheduled_start_at
                      ? showWhen(timerStates[e.id]!.scheduled_start_at!)
                      : "--:--"}
                </span>
                <label className="exam-schedule">
                  بدء العداد
                  <input
                    type="datetime-local"
                    value={
                      scheduleAt[e.id] ??
                      (timerStates[e.id]?.scheduled_start_at
                        ? localInput(timerStates[e.id]!.scheduled_start_at!)
                        : "")
                    }
                    onChange={(ev) =>
                      setScheduleAt((old) => ({ ...old, [e.id]: ev.target.value }))
                    }
                  />
                </label>
                <button
                  className="secondary"
                  disabled={
                    timerStates[e.id]?.is_active ||
                    !(
                      scheduleAt[e.id] ||
                      timerStates[e.id]?.scheduled_start_at
                    )
                  }
                  onClick={() =>
                    run(async () => {
                      const raw =
                        scheduleAt[e.id] ||
                        (timerStates[e.id]?.scheduled_start_at
                          ? localInput(timerStates[e.id]!.scheduled_start_at!)
                          : "");
                      const startAt = raw
                        ? Math.floor(new Date(raw).getTime() / 1000)
                        : 0;
                      if (!startAt || startAt <= Date.now() / 1000) {
                        throw new Error("اختر وقت بدء مستقبلياً للعداد.");
                      }
                      await api(base + "/exams/" + e.id + "/start", "POST", {
                        start_at: startAt,
                      });
                      setScheduleAt((old) => ({ ...old, [e.id]: "" }));
                      await refreshTimer(e.id);
                    })
                  }
                >
                  جدولة البدء
                </button>
                {timerStates[e.id]?.scheduled_start_at && (
                  <button
                    className="secondary"
                    onClick={() =>
                      run(async () => {
                        await api(base + "/exams/" + e.id + "/unschedule", "POST");
                        setScheduleAt((old) => ({ ...old, [e.id]: "" }));
                        await refreshTimer(e.id);
                      })
                    }
                  >
                    إلغاء الجدولة
                  </button>
                )}
                <button
                  onClick={() =>
                    run(async () => {
                      await api(base + "/exams/" + e.id + "/start", "POST");
                      await refreshTimer(e.id);
                    })
                  }
                  disabled={timerStates[e.id]?.is_active}
                >
                  {timerStates[e.id]?.scheduled_start_at
                    ? "تشغيل الآن"
                    : "تشغيل العداد"}
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await api(base + "/exams/" + e.id + "/stop", "POST");
                      await refreshTimer(e.id);
                    })
                  }
                  disabled={!timerStates[e.id]?.is_active}
                >
                  إيقاف العداد
                </button>
                <button
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await api(base + "/exams/" + e.id + "/extend", "POST", {
                        minutes: Number(extendMinutes || "10"),
                      });
                      setExtendMinutes("");
                      await refreshTimer(e.id);
                    })
                  }
                  disabled={!extendMinutes || Number(extendMinutes) < 1}
                >
                  تمديد للجميع
                </button>
                <label>
                  طالب
                  <select
                    value={extendStudentId}
                    onChange={(ev) => setExtendStudentId(ev.target.value)}
                  >
                    <option value="">اختر طالباً</option>
                    {(timerStates[e.id]?.students ?? []).map((s) => (
                      <option key={s.student_id} value={s.student_id}>
                        طالب {s.student_id}
                        {s.submitted ? " (سلّم)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await api(base + "/exams/" + e.id + "/extend", "POST", {
                        student_id: Number(extendStudentId),
                        minutes: Number(extendMinutes || "10"),
                      });
                      setExtendStudentId("");
                      setExtendMinutes("");
                      await refreshTimer(e.id);
                    })
                  }
                  disabled={
                    !extendStudentId ||
                    !extendMinutes ||
                    Number(extendMinutes) < 1
                  }
                >
                  تمديد للطالب
                </button>
                <label>
                  دقائق
                  <input
                    value={extendMinutes}
                    onChange={(ev) => setExtendMinutes(ev.target.value)}
                    type="number"
                    min="1"
                    max="180"
                    placeholder="10"
                  />
                </label>
              </>
            ) : e.submitted ? (
              version === e.id && attempt?.submitted ? null : <span className="timer-pill">{e.score == null ? "النتيجة قيد اعتماد المدرّس" : "درجتك: " + e.score}</span>
            ) : (
              <>
                <button
                  onClick={() =>
                    run(async () => {
                      await call(e.id);
                    })
                  }
                  disabled={!e.is_active || !online}
                >
                  فتح الاختبار
                </button>
                {!e.is_active && (
                  <>
                    <span className="timer-pill" title="سيُفتح في الوقت الذي حدده المدرّس">
                      {e.scheduled_start_at
                        ? "يبدأ الساعة " + showWhen(e.scheduled_start_at)
                        : "لم يبدأ المدرّس العداد بعد"}
                    </span>
                    <button
                      className="secondary"
                      disabled={!online}
                      onClick={() =>
                        run(async () => {
                          await refreshAvailability();
                        })
                      }
                      title="تحقق مما إذا فتح المدرّس الاختبار"
                    >
                      تحديث الحالة
                    </button>
                  </>
                )}
              </>
            )}
            {staff && (
              <button
                className="secondary"
                onClick={() =>
                  run(async () =>
                    setManage(
                      await api<typeof manage>(
                        base + "/exams/" + e.id + "/results",
                      ),
                    ),
                  )
                }
              >
                مراجعة النتائج
              </button>
            )}
          </div>
        </div>
      ))}
      {analytics && (
        <section className="card">
          <h2>تقرير توازن النسخ</h2>
          <div className="stats">
            <article>
              <strong>{analytics.versions.length}</strong>
              <span>نسخ</span>
            </article>
            <article>
              <strong>{pct(analytics.jaccard)}</strong>
              <span>متوسط Jaccard</span>
            </article>
            <article>
              <strong>{pct(analytics.shared)}</strong>
              <span>متوسط نسبة المشترك</span>
            </article>
          </div>
          {analytics.versions.map((v) => (
            <details key={v.id}>
              <summary>
                نسخة {v.id} · {v.ids.length} سؤال · تغطية {pct(v.coverage)} ·
                انحراف {v.deviation}
              </summary>
              {Object.entries(v.matrix).map(([topic, row]) => (
                <div className="chart" key={topic}>
                  <strong>{topic}</strong>
                  {Object.entries(row).map(([level, n]) => (
                    <label key={level}>
                      {level} · {n}
                      <meter min={0} max={v.ids.length} value={n} aria-label={topic + " · " + level} />
                    </label>
                  ))}
                </div>
              ))}
            </details>
          ))}
          <details>
            <summary>المقارنة الزوجية</summary>
            {analytics.pairs.map((p) => (
              <p key={p.a + "-" + p.b}>
                {p.a} / {p.b} · Jaccard {pct(p.jaccard)} · المشترك{" "}
                {pct(p.shared)}
              </p>
            ))}
          </details>
        </section>
      )}
      {manage.map((a) => (
        <section className="card" key={a.id}>
          <h2>محاولة {a.id}</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const grades = Object.fromEntries(
                a.open.map((q) => [q.id, Number(f.get(String(q.id)))]),
              );
              run(async () => {
                await api(base + "/results/" + a.id, "PATCH", { grades });
                setManage((m) =>
                  m.map((row) =>
                    row.id === a.id ? { ...row, released: true } : row,
                  ),
                );
              });
            }}
          >
            {a.open.map((q) => (
              <div key={q.id}>
                <strong>{q.text}</strong>
                <p>{q.answer || "لم يقدّم الطالب إجابة."}</p>
                {q.answer && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() =>
                      run(async () => {
                        const result = await api<{
                          questions: string[];
                          quote: string;
                          page: number;
                        }>(base + "/results/" + a.id + "/follow-up", "POST", {
                          question_id: q.id,
                        });
                        setFollow((old) => ({
                          ...old,
                          [a.id + "-" + q.id]: result,
                        }));
                      })
                    }
                  >
                    اقتراح سؤالين للمتابعة
                  </button>
                )}
                {follow[a.id + "-" + q.id] && (
                  <blockquote>
                    {follow[a.id + "-" + q.id].questions.map((text) => (
                      <p key={text}>{text}</p>
                    ))}
                    <small>
                      {follow[a.id + "-" + q.id].quote} · ص{" "}
                      {follow[a.id + "-" + q.id].page}
                    </small>
                  </blockquote>
                )}
                <label>
                  الدرجة
                  <input
                    required
                    name={String(q.id)}
                    type="number"
                    min="0"
                    max={q.points ?? a.points}
                  />
                </label>
              </div>
            ))}
            <button disabled={a.released}>
              {a.released ? "النتيجة معتمدة" : "اعتماد النتيجة"}
            </button>
          </form>
        </section>
      ))}
      {!!reviewExam && (staff || online) && <ExamReviewPanel key={reviewExam} base={base} exam={reviewExam} teacher={staff} close={() => setReviewExam(0)} />}
      {oralTeacher && <OralTeacher key={oralTeacher.exam + ":" + oralTeacher.mode} base={base} {...oralTeacher} />}
      {!staff && oralVersion > 0 && <OralInterview key={oralVersion} base={base} version={oralVersion} user={user.id} />}
      {attempt && (
        <section className="card exam-attempt">
          <h2>
            {attempt.submitted
              ? "تم تسليم الاختبار"
              : "الوقت المتبقي: " + clock(remaining)}
          </h2>
          {forced && <p className="exam-forced" role="status">{EXAM_EXIT_MESSAGE}</p>}
          {attempt.submitted && (
            <p>
              {resultScore == null
                ? "النتيجة قيد اعتماد المدرّس."
                : "درجتك: " + resultScore}
            </p>
          )}
          {!attempt.submitted && (
            <p>
              يُحفظ جوابك تلقائيًا، وينتقل الاختبار للسؤال التالي بعد{" "}
              {attempt.seconds_per_question || "انتهاء المدة"} ثانية.
            </p>
          )}
        </section>
      )}
      {active && current &&
        createPortal(
          <>
          <div className="exam-lock" role="dialog" aria-modal="true" aria-label="الاختبار">
            <div className="exam-lock__bar">
              <strong>اختبار قيد التنفيذ</strong>
              <span>الوقت المتبقي: {clock(remaining)}</span>
              {timed && (
                <span>
                  السؤال {activeIndex + 1} من {questions.length} ·{" "}
                  {questionLeft} ثانية
                </span>
              )}
            </div>
            <div className="exam-lock__body">
              <p className="exam-lock__hint">
                لا تغادر هذه الشاشة؛ أي خروج منها يسلّم اختبارك تلقائيًا. النسخ
                واللصق معطّلان بالكامل.
              </p>
              <div className="exam-lock__meta">
                <span>درجة السؤال: {current.points}</span>
                {timed && <span>· وقت السؤال: {questionLeft} ثانية</span>}
                <span>· نوع: {current.kind === "open" ? "إنشاءي" : current.kind === "true_false" ? "صح وخطأ" : "ضع دائرة"}</span>
              </div>
              <h2>
                {activeIndex + 1}. {current.text}
              </h2>
              {current.kind === "open" ? (
                <textarea
                  aria-label={"الإجابة عن السؤال " + (activeIndex + 1)}
                  value={editing[current.id] ?? ""}
                  onChange={(e) => queueSave(current.id, e.target.value)}
                />
              ) : (
                <div
                  className="exam-lock__options"
                  role="radiogroup"
                  aria-label={"الإجابة عن السؤال " + (activeIndex + 1)}
                >
                  {current.options.map((option) => (
                    <label
                      key={option}
                      className={(editing[current.id] ?? "") === option ? "chosen" : ""}
                    >
                      <input
                        type="radio"
                        name={"exam-question-" + current.id}
                        checked={(editing[current.id] ?? "") === option}
                        onChange={() => queueSave(current.id, option)}
                      />
                      <span>{option}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            {!timed && (
              <div className="exam-lock__foot">
                <button onClick={() => setConfirmSubmit(true)}>
                  تسليم الاختبار
                </button>
              </div>
            )}
          </div>
          {confirmSubmit && (
            <div className="exam-exit-backdrop" role="presentation">
              <div className="exam-exit-modal" role="alertdialog" aria-modal="true" aria-labelledby="exam-submit-title">
                <h2 id="exam-submit-title">تسليم الاختبار</h2>
                <p>هل تريد تسليم الاختبار الآن؟</p>
                <div className="exam-confirm-actions">
                  <button className="secondary" onClick={() => setConfirmSubmit(false)}>إلغاء</button>
                  <button onClick={() => void finish("manual")}>تسليم الاختبار</button>
                </div>
              </div>
            </div>
          )}
          </>,
          document.body,
        )}
    </>
  );
}
