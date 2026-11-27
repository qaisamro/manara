import { MasteryMap, type MasteryDestination } from "./mastery-map";
import { MASTERY_CHANGED, syncPractice } from "./mastery-data";
import { QuestionEditor } from "./question-editor";
import { CourseChat } from "./course-chat-view";
import { syncOtherCourseChats } from "./course-chat-store";
import { CourseCommunication } from "./course-communication";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  LayoutGrid,
  Layers,
  Library,
  ClipboardCheck,
  MessagesSquare,
  ShieldCheck,
  LogOut,
  Wifi,
  WifiOff,
  FileUp,
  PanelTop,
  Sparkles,
  Activity,
  ArrowLeft,
  GraduationCap,
  Users,
  UserCog,
} from "lucide-react";
import {
  api,
  localPacks,
  editPackEvents,
  type Profile,
  type CourseData,
  type LocalPack,
  type Question,
} from "./data";
import { installPack, deletePack, matches } from "./data";
import "@fontsource-variable/cairo";
import "./style.css";
import { Admin, Courses, Students, Teachers } from "./admin";
import { MaterialsCenter } from "./materials";
import { Guide } from "./guide";
import { GenerationPanel } from "./generation";
import { Exams } from "./workflows";
import { LibraryView } from "./studyLibrary";
import { AiSettings } from "./ai-settings";
import { CompetitionPanel } from "./competition";
import { EXAM_EXIT_EVENT, EXAM_EXIT_KEY, EXAM_EXIT_MESSAGE, isExamLocked } from "./examLock";

type Run = (work: () => Promise<void>) => void;

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "تعذرت العملية.";

const roleName = { admin: "مدير النظام", teacher: "المدرّس", student: "الطالب" };

const auditLabel: Record<string, string> = {
  "question.reviewed": "مراجعة سؤال",
  "question.edited": "تعديل سؤال",
  "question.deleted": "حذف سؤال",
  "material.edited": "تعديل مادة",
  "material.deleted": "حذف مادة",
  "exam.created": "إنشاء اختبار",
  "exam.started": "بدء اختبار",
  "exam.stopped": "إيقاف اختبار",
  "exam.extended_all": "تمديد لجميع الطلاب",
  "exam.extended_student": "تمديد لطالب محدد",
  "exam.result_released": "إعلان نتيجة",
  "pack.published": "نشر حزمة دراسية",
};
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const links = [
  ["overview", "نظرة عامة", LayoutGrid],
  ["courses", "المساقات", GraduationCap],
  ["guide", "دليل المستخدم", BookOpen],
  ["materials", "المواد التعليمية", BookOpen],
  ["review", "مراجعة الأسئلة", ClipboardCheck],
  ["bank", "بنك الأسئلة", Layers],
  ["mastery", "خريطة الإتقان", Activity],
  ["exams", "الاختبارات", PanelTop],
  ["communication", "تواصل المساق", Users],
  ["chat", "المساعد التعليمي", MessagesSquare],
  ["library", "مكتبة الدراسة", Library],
  ["students", "الطلاب", Users],
  ["teachers", "المدرّسون", UserCog],
  ["settings", "الإعدادات", Activity],
  ["transparency", "مصادر التعلم", ShieldCheck],
] as const;

const navByRole: Record<Profile["user"]["role"], readonly string[]> = {
  admin: ["overview", "courses", "students", "teachers", "settings", "transparency"],
  teacher: [
    "overview",
    "guide",
    "materials",
    "review",
    "bank",
    "mastery",
    "exams",
    "communication",
    "chat",
    "transparency",
  ],
  student: [
    "overview",
    "guide",
    "materials",
    "mastery",
    "exams",
    "communication",
    "chat",
    "library",
    "transparency",
  ],
};

function TestResults() {
  const [evidence, setEvidence] = useState<any>();
  useEffect(() => {
    fetch("/test-summary.json")
      .then((response) => (response.ok ? response.json() : undefined))
      .then(setEvidence)
      .catch(() => {});
  }, []);
  return (
    <section className="card">
      <h2>نتائج التحقق الآلي</h2>
      {evidence ? (
        <>
          <p>{evidence.date} · PHPUnit: {evidence.phpunit} اختبارات و{evidence.assertions} تحققًا. Vitest: {evidence.vitest}. Playwright: {evidence.playwright} دورات ناجحة.</p>
          <p>حاكى المتصفح انقطاع الاتصال. مراجعة المدرّس المستقلة والتثبيت على هاتف حقيقي قيد التحقق.</p>
        </>
      ) : <p>لا يتوفر تقرير اختبار مضمّن في هذا البناء.</p>}
    </section>
  );
}

function App() {
  const [profile, setProfile] = useState<Profile>();
  const [course, setCourse] = useState(0);
  const [data, setData] = useState<CourseData>();
  const [view, setView] = useState(location.hash.slice(1) || "overview");
  const [online, setOnline] = useState(navigator.onLine);
  const [packs, setPacks] = useState<LocalPack[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<"student" | "teacher" | "admin">(() => {
    if (location.hash === "#login-teacher") return "teacher";
    if (location.hash === "#login-admin") return "admin";
    return "student";
  });
  const [notice, setNotice] = useState("");
  const [examExitNotice, setExamExitNotice] = useState(false);
  const [studyTarget, setStudyTarget] = useState<MasteryDestination>();
  useEffect(() => {
    if (!online || profile?.user.role !== "student" || !sessionStorage.getItem("manara-token")) return;
    let active = true;
    const sync = () => void syncPractice(profile.user.id, profile.courses.map((item) => item.id), () => active).catch(() => {
      // Keep local evidence pending for the next retry.
    });
    sync();
    const timer = window.setInterval(sync, 30_000);
    window.addEventListener(MASTERY_CHANGED, sync);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener(MASTERY_CHANGED, sync); };
  }, [online, profile]);
  useEffect(() => {
    if (!online || !profile || !sessionStorage.getItem("manara-token")) return;
    let cancelled = false;
    const other = profile.courses.filter((item) => item.id !== course).map((item) => item.id);
    void syncOtherCourseChats(profile.user.id, other, () => cancelled).catch(() => {
      // Pending records remain queued for the next connection or course visit.
    });
    return () => { cancelled = true; };
  }, [profile, course, online]);
  const run: Run = async (work) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () =>
    setData(await api<CourseData>("/courses/" + course));
  const load = async () => {
    const p = await api<Profile>("/me");
    setProfile(p);
    sessionStorage.setItem("manara-profile", JSON.stringify(p));
    setCourse(p.courses[0]?.id || 0);
  };
  const go = (id: string) => {
    setStudyTarget(undefined);
    setView(id);
    location.hash = id;
    setError("");
    setNotice("");
  };
  useEffect(() => {
    const reconnect = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine && !sessionStorage.getItem("manara-token")) {
        setProfile(undefined);
      }
    };
    const hash = () => {
      if (isExamLocked()) {
        window.dispatchEvent(new Event("manara-exam-exit"));
        return;
      }
      setView(location.hash.slice(1) || "overview");
      if (location.hash === "#login-teacher") setRole("teacher");
      else if (location.hash === "#login-admin") setRole("admin");
      else if (location.hash === "#login-student") setRole("student");
      else if (location.hash === "#overview")
        setRole((current) => (current === "admin" ? "student" : current));
    };
    const unauthorized = () => {
      setProfile(undefined);
      setData(undefined);
      setError("انتهت الجلسة، سجّل الدخول من جديد.");
      setView("overview");
      location.hash = "overview";
    };
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    window.addEventListener("hashchange", hash);
    window.addEventListener("manara-unauthorized", unauthorized);
    localPacks()
      .then((items) => {
        setPacks(items);
        if (navigator.onLine || sessionStorage.getItem("manara-token")) return;
        const owner = Number(localStorage.getItem("manara-offline-owner"));
        const available = items.find((pack) => pack.owner === owner);
        if (!available) return;
        setProfile({ user: { id: owner, role: "student", name: "مكتبة الدراسة" }, courses: [] });
        setCourse(available.course);
        go("library");
      })
      .catch((e) => setError(errorText(e)));
    if (sessionStorage.getItem("manara-token")) {
      const cached = sessionStorage.getItem("manara-profile");
      const issued = Number(sessionStorage.getItem("manara-token-at") || 0);
      if (issued && Date.now() - issued >= TOKEN_TTL_MS - 60_000) {
        sessionStorage.removeItem("manara-token");
        sessionStorage.removeItem("manara-token-at");
        sessionStorage.removeItem("manara-profile");
        setError("انتهت الجلسة، سجّل الدخول من جديد.");
      } else if (navigator.onLine) {
        load().catch((e) => {
          if (sessionStorage.getItem("manara-token"))
            setError(errorText(e));
        });
      } else if (cached) {
        const previous = JSON.parse(cached) as Profile;
        setProfile(previous);
        setCourse(previous.courses[0]?.id || 0);
      }
    }
    return () => {
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
      window.removeEventListener("hashchange", hash);
      window.removeEventListener("manara-unauthorized", unauthorized);
    };
  }, []);
  useEffect(() => {
    if (!profile) return;
    if (!navByRole[profile.user.role].includes(view)) {
      setView("overview");
      location.hash = "overview";
    }
  }, [profile, view]);
  useEffect(() => {
    if (course && online && profile && sessionStorage.getItem("manara-token")) {
      let current = true;
      api<CourseData>("/courses/" + course)
        .then((next) => { if (current) setData(next); })
        .catch((e) => { if (current) setError(errorText(e)); });
      return () => { current = false; };
    }
  }, [course, online, profile]);
  useEffect(() => {
    const show = () => {
      sessionStorage.removeItem(EXAM_EXIT_KEY);
      setExamExitNotice(true);
    };
    if (sessionStorage.getItem(EXAM_EXIT_KEY) === "1") show();
    window.addEventListener(EXAM_EXIT_EVENT, show);
    return () => window.removeEventListener(EXAM_EXIT_EVENT, show);
  }, []);
  useEffect(() => {
    if (!online || !profile || !sessionStorage.getItem("manara-token")) return;
    let active = true;
    async function sync() {
      for (const pack of await localPacks()) {
        if (!active || pack.owner !== profile?.user.id || !pack.events.length)
          continue;
        const events = pack.events.slice(0, 200);
        await api(
          "/courses/" + pack.course + "/packs/" + pack.id + "/progress",
          "POST",
          { events },
        );
        await editPackEvents(pack.key, (current) =>
          current.filter((event) => !events.includes(event)),
        );
      }
      if (active) setPacks(await localPacks());
    }
    sync().catch((e) => {
      if (active) setError(errorText(e));
    });
    return () => {
      active = false;
    };
  }, [online, profile, packs.map((p) => p.events.length).join(",")]);
  const submitLogin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    run(async () => {
      const { token } = await api<{ token: string }>("/login", "POST", fields);
      sessionStorage.setItem("manara-token", token);
      sessionStorage.setItem("manara-token-at", String(Date.now()));
      await load();
      go("overview");
    });
  };
  const examExitModal = examExitNotice ? (
    <div className="exam-exit-backdrop" role="presentation">
      <div className="exam-exit-modal" role="alertdialog" aria-modal="true" aria-labelledby="exam-exit-title">
        <h2 id="exam-exit-title">تم الخروج من الاختبار</h2>
        <p>{EXAM_EXIT_MESSAGE}</p>
        <button onClick={() => setExamExitNotice(false)}>حسناً</button>
      </div>
    </div>
  ) : null;
  if (!profile)
    return (
      <>
        {examExitModal}
        <div className="landing-v14">
          <div className="v14-scene" aria-hidden="true" />
          <div className="v14-weather" aria-hidden="true">
            <span className="v14-rain" />
            <span className="v14-rain v14-rain-second" />
          </div>
          <div className="v14-shade" aria-hidden="true" />
          <div className="v14-edge-mist" aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="v14-breeze" aria-hidden="true"><i /><i /><i /><i /></div>
          <section className="v14-panel" aria-label="تسجيل الدخول">
            <div className="v14-logo" aria-hidden="true">
              <svg width="58" height="48" viewBox="0 0 64 52" fill="none">
                <path d="M5 31a27 27 0 0 1 54-1" stroke="#7acbff" strokeWidth={1.5} />
                <path d="M25 39l3-23h8l3 23M25 16h14l-7-7zM33 19l23 8-23-2" stroke="#eefaff" strokeWidth={1.7} strokeLinejoin="round" />
                <path d="M3 45Q17 31 32 42T61 43" stroke="#83caff" strokeWidth={3} />
              </svg>
            </div>
            <h1>مَنارة</h1>
            <p className="v14-tagline">لتعليم طرق لا تنتهي</p>
            <div className="v14-glass">
              {role === "admin" ? (
                <div className="v14-admin-mode" role="status">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="4" y="10" width="16" height="11" rx="2" />
                    <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
                  </svg>
                  <span>بوابة الإدارة</span>
                </div>
              ) : (
                <div className="v14-roles">
                  <button
                    type="button"
                    className={role === "student" ? "active" : undefined}
                    aria-pressed={role === "student"}
                    onClick={() => setRole("student")}
                  >
                    <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m2 9 10-5 10 5-10 5-10-5Z" />
                      <path d="M6 11v5c3 4 9 4 12 0v-5M22 9v7" />
                    </svg>
                    <span>طالب</span>
                  </button>
                  <button
                    type="button"
                    className={role === "teacher" ? "active" : undefined}
                    aria-pressed={role === "teacher"}
                    onClick={() => setRole("teacher")}
                  >
                    <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="9" y="3" width="13" height="13" rx="2" />
                      <path d="M13 7h5m-5 4h3M2 21v-3a4 4 0 0 1 8 0v3m0-6 3-3" />
                      <circle cx="6" cy="9" r="3" />
                    </svg>
                    <span>مدرّس</span>
                  </button>
                </div>
              )}
              <form onSubmit={submitLogin}>
                <input type="hidden" name="role" value={role} />
                <div className="v14-field">
                  <input
                    key={role}
                    id="login-email"
                    name="email"
                    defaultValue={role === "teacher" ? "teacher@manara.test" : role === "admin" ? "admin@manara.test" : "student1@manara.test"}
                    type="email"
                    aria-label="اسم المستخدم"
                    autoComplete="off"
                    required
                  />
                  <svg className="v14-field-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21v-2a8 8 0 0 1 16 0v2z" />
                  </svg>
                </div>
                <div className="v14-field">
                  <input
                    id="login-password"
                    name="password"
                    type="password"
                    aria-label="كلمة المرور"
                    placeholder="كلمة المرور"
                    autoComplete="off"
                    required
                  />
                  <svg className="v14-field-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
                    <rect x="5" y="10" width="14" height="11" rx="2" />
                    <path d="M8 10V6a4 4 0 0 1 8 0v4" />
                  </svg>
                </div>
                <button className="v14-primary" disabled={busy}>{busy ? "جارٍ الدخول…" : "تسجيل الدخول ←"}</button>
              </form>
              <div className="v14-status" role={error ? "alert" : "status"}>{error}</div>
              <p className="v14-note">
                {role === "admin"
                  ? "بوابة الإدارة • حساب المدير فقط"
                  : "معاينة مستقلة • حسابات اصطناعية فقط"}
              </p>
            </div>
          </section>
        </div>
      </>
    );
  const staff = profile.user.role !== "student";
  const base = "/courses/" + course;
  const available = links.filter(([id]) =>
    navByRole[profile.user.role].includes(id),
  );
  const homeAction =
    profile.user.role === "admin"
      ? ["courses", "إدارة المساقات"]
      : staff
        ? ["materials", "إدارة المواد التعليمية"]
        : ["library", "افتح مكتبة الدراسة"];
  return (
    <>
      {examExitModal}
      <div className={"shell" + (view === "chat" && course ? " shell--chat" : "")}>
        <aside>
          <div className="brand">منارة</div>
          <div className="nav" aria-label="التنقل">
            {available.map(([id, label, Icon]) => (
              <button
                key={id}
                className={view === id ? "active" : ""}
                onClick={() => go(id)}
              >
                <Icon size={19} />
                {label}
              </button>
            ))}
          </div>
          <button
            className="exit"
            onClick={() =>
              run(async () => {
                try {
                  if (online && sessionStorage.getItem("manara-token"))
                    await api("/logout", "POST");
                } catch {
                }
                sessionStorage.removeItem("manara-token");
                sessionStorage.removeItem("manara-token-at");
                sessionStorage.removeItem("manara-profile");
                localStorage.removeItem("manara-offline-owner");
                setProfile(undefined);
                setData(undefined);
              })
            }
          >
            <LogOut size={18} /> تسجيل الخروج
          </button>
        </aside>
        <div className="workspace">
          <a className="skip-link" href="#main-content" onClick={(event) => {
            event.preventDefault();
            document.getElementById("main-content")?.focus();
          }}>انتقل إلى المحتوى</a>
          <header>
            <div>
              {profile.user.name}
              <small>{roleName[profile.user.role]}</small>
            </div>
            <span className={"connection " + (!online ? "offline" : "")}>
              {online ? <Wifi size={16} /> : <WifiOff size={16} />}{" "}
              {online ? "متصل" : "دون اتصال"}
            </span>
          </header>
          <main id="main-content" tabIndex={-1}>
            <div className="breadcrumbs">
              منارة / {available.find(([id]) => id === view)?.[1] || "نظرة عامة"}
            </div>
            {view !== "guide" && view !== "materials" && profile.courses.length > 1 && (
              <label data-guide-target="course-select">
                المساق
                <select
                  aria-label="المساق"
                  value={course}
                  onChange={(e) => setCourse(Number(e.target.value))}
                >
                  {profile.courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {error && (
              <div role="alert" className="message error">
                {error}
              </div>
            )}
            {notice && (
              <div role="status" className="message">
                {notice}
              </div>
            )}
            {busy && (
              <div role="status" className="message">
                جارٍ تنفيذ العملية…
              </div>
            )}
            {profile.user.role !== "admin" && (
              <Guide key={`guide:${profile.user.id}`} role={profile.user.role} status={profile.user.onboarding_status}
                view={view} ready={view === "materials" || view === "library" || !online || !course || data?.course.id === course || Boolean(error)}
                canStart={online && !busy && !examExitNotice} go={go} />
            )}
            {!!course && profile.user.role !== "admin" && <div className="course-chat-host" hidden={view !== "chat"}>
              <CourseChat key={profile.user.id + ":" + course} course={course} owner={profile.user.id}
                title={profile.courses.find((item) => item.id === course)?.title ?? ""} online={online}
                packs={packs.filter((pack) => pack.owner === profile.user.id && pack.course === course)}
                student={profile.user.role === "student"} conceptPrompt={studyTarget?.view === "chat" ? studyTarget.concept : undefined}
                practicePrompt={studyTarget?.view === "chat" && studyTarget.practice} visible={view === "chat"} />

            </div>}
            {view === "guide" && profile.user.role !== "admin" ? null : view === "courses" && online && profile.user.role === "admin" ? (
              <Courses run={run} refresh={load} note={setNotice} />
            ) : view === "students" && online && profile.user.role === "admin" ? (
              <Students run={run} note={setNotice} />
            ) : view === "teachers" && online && profile.user.role === "admin" ? (
              <Teachers run={run} note={setNotice} />
            ) : view === "settings" && online && profile.user.role === "admin" ? (
              <>
                <AiSettings run={run} note={setNotice} />
                <Admin run={run} note={setNotice} />
              </>
            ) : view === "mastery" && !!course && profile.user.role !== "admin" ? (
              <MasteryMap key={profile.user.id + ":" + course} owner={profile.user.id} course={course}
                title={profile.courses.find((item) => item.id === course)?.title ?? ""}
                student={profile.user.role === "student"} online={online}
                packs={packs.filter((pack) => pack.owner === profile.user.id && pack.course === course)}
                open={(target) => { go(target.view); setStudyTarget(target); }} />
            ) : view === "library" ? (
              <LibraryView key={`library:${profile.user.id}`}
                data={data?.course.id === course ? data : undefined}
                packs={packs.filter((p) => p.owner === profile.user.id)}
                refresh={() => localPacks().then(setPacks)}
                owner={profile.user.id}
                course={course}
                online={online}
                run={run}
                openPack={studyTarget?.view === "library" ? studyTarget.pack : undefined}
              />
            ) : view === "materials" && online ? (
              <MaterialsCenter key={`materials:${profile.user.id}`} owner={profile.user.id} courseId={course} staff={staff}
                selectCourse={setCourse} run={run} refresh={async () => { if (course) await refresh(); }} note={setNotice} go={go}
                openMaterialId={studyTarget?.view === "materials" ? studyTarget.material : undefined} />
            ) : view === "chat" && course && profile.user.role !== "admin" ? null
            : view === "communication" && online && course && profile.user.role !== "admin" ? (
              <CourseCommunication key={course} base={base} title={profile.courses.find((item) => item.id === course)?.title} teacher={profile.user.role === "teacher"} run={run} />
            ) : view === "exams" && data && data.course.id === course && (online || profile.user.role === "student") ? (
              <Exams key={course} staff={staff} user={profile.user} data={data} run={run} refresh={refresh} base={base} online={online} />
            ) : !online ? (
              <Empty>
                افتح مكتبة الدراسة أو المساعد التعليمي للوصول إلى مواد المساق المحفوظة.
              </Empty>
            ) : !data || data.course.id !== course ? (
              course && !error ? <section className="card skeleton" aria-live="polite" aria-busy="true">
                <p>جارٍ تحميل المساق…</p><span /><span />
              </section> : <Empty>{course ? "تعذر تحميل بيانات المساق." : "لا توجد مساقات متاحة."}</Empty>
            ) : (
              <>
                {view === "overview" && (
                  <>
                    <section className="hero">
                      <div className="hero-copy">
                        <p className="eyebrow">مساحة المساق</p>
                        <h1 data-guide-target="dashboard">{data.course.title}</h1>
                        <p>{data.course.description}</p>
                        <button
                          className="hero-cta"
                          onClick={() => go(homeAction[0])}
                        >
                          {homeAction[1]}
                          <ArrowLeft size={18} aria-hidden="true" />
                        </button>
                        {!staff && (
                          <button className="secondary course-chat-button" onClick={() => go("chat")}>
                            <MessagesSquare size={18} aria-hidden="true" />
                            محادثة مساق {data.course.title}
                          </button>
                        )}
                      </div>
                      <div className="hero-stats">
                        <article>
                          <strong>{data.stats?.generated ?? 0}</strong>
                          <span>من مزود التوليد</span>
                        </article>
                        <article>
                          <strong>{data.stats?.approved ?? 0}</strong>
                          <span>معتمد</span>
                        </article>
                        <article>
                          <strong>{data.stats?.rejected ?? 0}</strong>
                          <span>مرفوض</span>
                        </article>
                      </div>
                    </section>
                    <section className="card">
                      <h2>ملخص المساق</h2>
                      <p>{data.course.description}</p>
                    </section>
                  </>
                )}
                {view === "review" && staff && (
                  <Review key={course + ":review"} bank={false} questions={data.questions} run={run} base={base} refresh={refresh} />
                )}
                {view === "bank" && staff && (
                  <Review key={course + ":bank"} bank={true} concept={studyTarget?.view === "bank" ? studyTarget.concept : undefined} questions={data.questions} run={run} base={base} refresh={refresh} />
                )}
                {view === "transparency" ? <TransparencyView data={data} staff={staff} /> : null}
              </>
            )}
          </main>
        </div>
      </div>
    </>
  );
}

function Review({ bank, questions, run, base, refresh, concept }: { bank: boolean; concept?: string; questions: Question[]; run: Run; base: string; refresh: () => Promise<void> }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(bank ? "approved" : "draft");
  const [ids, setIds] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const filtered = questions.filter((q) => (!status || q.status === status) && (!concept || q.topic === concept) && (q.text + " " + q.topic).includes(search));
  function batch(next: string) {
    run(async () => {
      await api(base + "/questions/review", "POST", { ids, status: next, reason: reason || null });
      setIds([]);
      await refresh();
    });
  }
  return <>
    <h1 data-guide-target={bank ? "bank-title" : "review-title"}>{bank ? "بنك الأسئلة" : "مراجعة الأسئلة"}</h1>
    <div className="fields">
      {concept && <p dir="auto">{concept}</p>}
      <label>بحث<input value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      {!bank && <label>الحالة<select value={status} onChange={(e) => { setStatus(e.target.value); setIds([]); }}>
        <option value="">الكل</option><option value="draft">مسودة</option>
        <option value="approved">معتمد</option><option value="rejected">مرفوض</option>
      </select></label>}
    </div>
    {!bank && ids.length > 0 && <div className="card actions">
      <span>المحددة: {ids.length}</span><button onClick={() => batch("approved")}>اعتماد المجموعة</button>
      <label>سبب رفض المجموعة<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button className="secondary" disabled={!reason.trim()} onClick={() => batch("rejected")}>رفض المجموعة</button>
    </div>}
    {!filtered.length && <Empty>لا توجد أسئلة مطابقة.</Empty>}
    {filtered.map((q) => <details className="card" key={q.id}>
      <summary>{q.text} <small>{q.topic} · {q.level}{q.demo ? " · تجريبي" : ""}{q.reviewed_at ? " · راجعه المدرّس" : ""}</small></summary>
      {!bank && <label className="check"><input type="checkbox" checked={ids.includes(q.id)}
        onChange={(e) => setIds((current) => e.target.checked ? [...current, q.id] : current.filter((id) => id !== q.id))} /> إدراج في المراجعة الجماعية</label>}
      <blockquote>{q.quote}<small>الصفحة {q.page}</small></blockquote>
      <p><strong>الهدف التعليمي</strong> {q.objective}</p><p><strong>الشرح</strong> {q.explanation}</p>
      <p><strong>الخطأ الشائع</strong> {q.misconception}</p>
      <details><summary>المقطع الأصلي</summary><p>{q.source}</p></details>
      <QuestionEditor key={JSON.stringify(q)} question={q} base={base} run={run} refresh={refresh} bank={bank} />
    </details>)}
  </>;
}

function TransparencyView({ data, staff }: { data?: CourseData; staff: boolean }) {
  return (
    <>
      <header className="admin-page-head">
        <h1>مصادر التعلم والتقييم</h1>
        <span className="admin-stat">شفافية كاملة</span>
      </header>
      <section className="transparency-hero">
        <div className="transparency-hero-icon">📚</div>
        <div>
          <h2>من أين تأتي الأسئلة والدرجات؟</h2>
          <p>
            كل سؤال في منارة مرتبط بمقتطف من ملف المساق (اقتباس). وجود
            الاقتباس شرط للقبول، وتظل المراجعة والدرجات الرسمية بيد
            المدرّس. الذكاء الاصطناعي يقترح، والمدرّس يعتمد.
          </p>
        </div>
      </section>
      <section className="transparency-grid">
        <article className="transparency-card">
          <div className="transparency-card-icon">📄</div>
          <h3>مصادر التعلم</h3>
          <p>تستند المسودات إلى مادة المساق. كل سؤال يحمل اقتباسًا ورقم صفحة ومعرّف الملف.</p>
        </article>
        <article className="transparency-card">
          <div className="transparency-card-icon">🤖</div>
          <h3>التوليد بالذكاء الاصطناعي</h3>
          <p>عند تفعيله، يرسل مقاطع المادة للمزود لتوليد مسودات. المدرّس يراجع ويعتمد.</p>
        </article>
        <article className="transparency-card">
          <div className="transparency-card-icon">👨‍🏫</div>
          <h3>المراجعة والدرجات</h3>
          <p>المراجعة والدرجات الرسمية بيد المدرّس فقط. AI لا يعتمد أي شيء تلقائيًا.</p>
        </article>
        <article className="transparency-card">
          <div className="transparency-card-icon">📦</div>
          <h3>مكتبة الدراسة</h3>
          <p>تخزّن كتب الدراسة على هذا المتصفح بعد طلب تنزيلها.</p>
        </article>
      </section>
      <TestResults />
      {staff && data && (
        <>
          <section className="card">
            <h2>إحصائيات التوليد</h2>
            <div className="stats">
              {data.stats &&
                Object.entries(data.stats).map(([key, count]) => (
                  <article key={key}>
                    <strong>{count}</strong>
                    <span>
                      {{
                        generated: "من مزود التوليد",
                        approved: "معتمد",
                        rejected: "مرفوض",
                        edited: "عُدّل",
                      }[key]}
                    </span>
                  </article>
                ))}
            </div>
          </section>
          <section className="card transparency-section">
            <h2>سجل التوليد (AI)</h2>
            {!data.ai.length && <p className="admin-empty">لا توجد طلبات مسجّلة.</p>}
            {data.ai.map((row) => (
              <div className="transparency-log-row" key={row.id}>
                <span className="transparency-log-provider">
                  {row.provider} {row.model && "· " + row.model}
                </span>
                <span className={"transparency-log-status " + (row.status === "ok" ? "ok" : "err")}>
                  {row.status}
                </span>
                {row.tokens !== null && <span className="transparency-log-meta">{row.tokens} رمز</span>}
                {row.error && <span className="transparency-log-error">{row.error}</span>}
              </div>
            ))}
          </section>
          <section className="card transparency-section">
            <h2>سجل المراجعات (Audit)</h2>
            {!data.audit.length && <p className="admin-empty">لا توجد مراجعات مسجّلة.</p>}
            {data.audit.map((row) => (
              <details className="transparency-audit" key={row.id}>
                <summary>
                  <strong>{auditLabel[row.action] || row.action}</strong>
                  <span className="transparency-audit-date">{row.created_at}</span>
                </summary>
                <pre>{row.details}</pre>
              </details>
            ))}
          </section>
        </>
      )}
    </>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js?release=" + encodeURIComponent(new URL(import.meta.url).pathname), { updateViaCache: "none" })
    .catch(() => { /* The current session remains usable without an offline shell. */ });
}


