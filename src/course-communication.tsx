import { useEffect, useRef, useState, type FormEvent } from "react";
import { BookOpen, ChevronDown, ClipboardList, Download, FileText, Megaphone, MessageCircle, MessagesSquare, Plus, Send, Users } from "lucide-react";
import "./course-communication.css";
import { api } from "./data";

type Submission = { id: number; student_id: number; body: string | null; filename: string | null; feedback: string | null; grade: number | null };
type Post = { id: number; title: string; body: string; kind: string; filename: string | null; created_at?: string;
  replies: { id: number; name: string | null; body: string }[]; submissions: Submission[] };
type Feed = { students: { id: number; name: string }[]; posts: Post[]; pages: number };
const labels = { note: "ملاحظة", announcement: "إعلان", message: "رسالة", assignment: "واجب" };

const icons = { note: FileText, announcement: Megaphone, message: MessageCircle, assignment: ClipboardList };
const dateFormat = new Intl.DateTimeFormat("ar", { dateStyle: "medium" });

function displayDate(value?: string) {
  if (!value) return null;
  const date = new Date(value.replace(" ", "T") + (value.includes("T") ? "" : "Z"));
  return Number.isNaN(date.getTime()) ? null : dateFormat.format(date);
}

export function CourseCommunication({ base, title, teacher, run }: { base: string; title?: string; teacher: boolean; run: (work: () => Promise<void>) => void }) {
  const [data, setData] = useState<Feed>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [page, setPage] = useState(1);
  const composer = useRef<HTMLDetailsElement>(null);
  const [busy, setBusy] = useState(false);
  const path = base + "/communication";
  const load = async () => {
    setLoadFailed(false);
    try {
      setData(await api<Feed>(path + "?page=" + page));
    } catch (error) {
      setLoadFailed(true);
      throw error;
    }
  };
  useEffect(() => { run(load); }, [path, page]);
  function submit(event: FormEvent<HTMLFormElement>, target: string, method: string, json = false) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (busy) return;
    setBusy(true);
    run(async () => {
      try {
        const body = json ? Object.fromEntries(values) : values;
        await api(target, method, body);
        if (target === path && page !== 1) setPage(1);
        else await load();
        if (target === path || target.endsWith("/replies")) form.reset();
        if (target === path && composer.current) composer.current.open = false;
      } finally { setBusy(false); }
    });
  }
  function file(url: string, filename: string) {
    return <button type="button" className="secondary communication-attachment" onClick={() => run(async () => {
      const blob = await api<Blob>(url, "GET", undefined, false, "blob");
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    })}><Download size={17} aria-hidden="true" /><span dir="auto">{filename}</span><span className="communication-download-label">تنزيل</span></button>;
  }
  return <div className="communication" dir="rtl">
    <header className="communication-hero">
      <div className="communication-hero-mark"><MessagesSquare size={32} strokeWidth={1.6} aria-hidden="true" /></div>
      <div className="communication-hero-copy">
        <h1>تواصل المساق</h1>
        {title && <div className="communication-course"><BookOpen size={16} aria-hidden="true" /><span dir="auto">{title}</span></div>}
      </div>
      {teacher && <button className="communication-create" type="button" onClick={() => {
        if (!composer.current) return;
        composer.current.open = true;
        composer.current.querySelector("input")?.focus();
      }}><Plus size={19} aria-hidden="true" /> منشور جديد</button>}
    </header>
    <div className={"communication-layout" + (teacher ? " has-roster" : "")}>
      <div className="communication-feed">
        {teacher && <details ref={composer} className="communication-surface communication-disclosure communication-composer">
          <summary><span><Megaphone size={19} aria-hidden="true" /> نشر للمساق</span><ChevronDown size={18} aria-hidden="true" /></summary>
          <form onSubmit={(event) => submit(event, path, "POST")}>
            <div className="communication-form-row">
              <label>النوع <select name="kind" defaultValue="announcement">{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label>العنوان <input name="title" dir="auto" required maxLength={150} /></label>
            </div>
            <label>النص أو المرجع <textarea name="body" dir="auto" rows={4} required maxLength={10000} /></label>
            <label>ملف مرفق <input name="file" type="file" /></label>
            <button disabled={busy}><Send size={16} aria-hidden="true" /> نشر</button>
          </form>
        </details>}
        <h2 className="communication-feed-title">منشورات المساق</h2>
        {!data && <div className="communication-surface communication-empty">{loadFailed ? <>
          <p>تعذّر تحميل المنشورات.</p>
          <button type="button" className="secondary" onClick={() => run(load)}>إعادة المحاولة</button>
        </> : <p role="status">جارٍ تحميل المنشورات…</p>}</div>}
        {data && !data.posts.length && <div className="communication-surface communication-empty">
          <MessagesSquare size={30} aria-hidden="true" /><h3>لا توجد منشورات بعد</h3>
        </div>}
        {data?.posts.map((post) => {
          const kind = post.kind as keyof typeof labels;
          const Icon = icons[kind] ?? FileText;
          const date = displayDate(post.created_at);
          return <article className="communication-surface communication-post" key={post.id}>
            <div className="communication-post-meta">
              <span className={"communication-tag communication-tag--" + kind}><Icon size={16} aria-hidden="true" />{labels[kind] ?? "منشور"}</span>
              {date && <time dateTime={post.created_at}>{date}</time>}
            </div>
            <h3 dir="auto">{post.title}</h3>
            <p dir="auto" className="communication-text">{post.body}</p>
            {post.filename && file(path + "/" + post.id + "/attachment", post.filename)}
            {post.kind === "assignment" && <section className="communication-assignment">
              <h4><ClipboardList size={18} aria-hidden="true" />{teacher ? "تسليمات الطلاب" : "تسليم الواجب"}</h4>
              {!teacher && <form onSubmit={(event) => submit(event, path + "/" + post.id + "/submission", "POST")}>
                <label>إجابتك <textarea name="body" dir="auto" rows={3} defaultValue={post.submissions[0]?.body ?? ""} maxLength={10000} /></label>
                <label>ملف الإجابة <input name="file" type="file" /></label>
                <button disabled={busy}><Send size={16} aria-hidden="true" />{post.submissions.length ? "تحديث التسليم" : "تسليم الواجب"}</button>
              </form>}
              {teacher && !post.submissions.length && <p>لا توجد تسليمات بعد.</p>}
              {post.submissions.map((entry) => <div className="communication-submission" key={entry.id}>
                <div className="communication-submission-head"><strong dir="auto">{teacher ? data.students.find((student) => student.id === entry.student_id)?.name ?? "طالب" : "تسليمك"}</strong>
                  {entry.grade !== null && <span className="communication-grade">{entry.grade} / 100</span>}</div>
                {entry.body && <p dir="auto" className="communication-text">{entry.body}</p>}
                {entry.filename && file(base + "/submissions/" + entry.id + "/attachment", entry.filename)}
                {teacher ? <form onSubmit={(event) => submit(event, base + "/submissions/" + entry.id, "PATCH", true)}>
                  <label>التقييم من ١٠٠ <input name="grade" type="number" min={0} max={100} defaultValue={entry.grade ?? ""} /></label>
                  <label>ملاحظات خاصة للطالب <textarea name="feedback" dir="auto" rows={3} defaultValue={entry.feedback ?? ""} maxLength={5000} /></label>
                  <button disabled={busy}>حفظ المراجعة</button>
                </form> : entry.feedback && <p dir="auto" className="communication-text">{entry.feedback}</p>}
              </div>)}
            </section>}
            <details className="communication-disclosure communication-replies">
              <summary><span><MessageCircle size={18} aria-hidden="true" /> الردود <span className="communication-count">{post.replies.length}</span></span><ChevronDown size={18} aria-hidden="true" /></summary>
              {post.replies.map((reply) => <div className="communication-reply" key={reply.id}>
                <span className="communication-avatar" aria-hidden="true">{reply.name?.trim().charAt(0) || "؟"}</span>
                <div><strong dir="auto">{reply.name || "مستخدم"}</strong><p dir="auto" className="communication-text">{reply.body}</p></div>
              </div>)}
              <form onSubmit={(event) => submit(event, path + "/" + post.id + "/replies", "POST", true)}>
                <label>تعليق أو رد <textarea name="body" dir="auto" rows={2} required maxLength={4000} /></label>
                <button disabled={busy}><Send size={16} aria-hidden="true" /> إرسال الرد</button>
              </form>
            </details>
          </article>;
        })}
        {(data?.pages ?? 0) > 1 && <nav className="communication-pagination" aria-label="صفحات المنشورات">
          <button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
          <span>{page} / {data?.pages}</span>
          <button className="secondary" disabled={page >= (data?.pages ?? 1)} onClick={() => setPage(page + 1)}>التالي</button>
        </nav>}
      </div>
      {teacher && <section className="communication-surface communication-roster">
        <div className="communication-roster-heading"><span><Users size={20} aria-hidden="true" /><h2>الطلاب</h2></span>
          {data && <span className="communication-count">{data.students.length}</span>}</div>
        {data?.students.length ? <ul>{data.students.map((student) => <li key={student.id}>
          <span className="communication-avatar" aria-hidden="true">{student.name.trim().charAt(0)}</span><span dir="auto">{student.name}</span>
        </li>)}</ul> : <p>{data ? "لا يوجد طلاب مسجّلون." : "جارٍ تحميل الطلاب…"}</p>}
      </section>}
    </div>
  </div>;
}
