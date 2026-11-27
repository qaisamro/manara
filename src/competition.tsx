import { useEffect, useState } from "react";
import { api } from "./data";

type Snapshot = {
  model: string;
  subject: string;
  generation_ms: number;
  questions: {text: string; answer: string; quote: string; source: string}[];
  cards: {front: string; back: string}[];
  exam: {versions: number; sizes: number[]; jaccard: number; overlap: number[][]; balance: Record<string,Record<string,number>>[]};
  tutor: {reply: string; sources: {quote?: string}[]};
};
type Competition = {
  enabled: boolean;
  snapshot?: Snapshot;
  accounts?: string[];
  requests?: Record<string, number>;
  rejections?: number;
  citation_demo?: {quote:string;valid:boolean}[];
};

export function CompetitionPanel({run}: {run: (task: () => Promise<void>) => void}) {
  const [mode, setMode] = useState<Competition>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    run(async () => { const next = await api<Competition>("/admin/competition"); if (active) setMode(next); });
    return () => { active = false; };
  }, []);
  const snapshot = mode?.snapshot;
  return <section className="card competition">
    <h2>وضع المسابقة · Competition Mode</h2>
    {mode && <button className="secondary" type="button" aria-pressed={mode.enabled}
      onClick={() => run(async () => setMode(await api("/admin/competition", "PATCH", {enabled: !mode.enabled})))}>
      {mode.enabled ? "إيقاف وضع المسابقة" : "تشغيل وضع المسابقة"}
    </button>}
    {snapshot && <>
      <div className="actions">
        {mode.accounts?.includes("teacher") && <a className="button secondary" href="/#login-teacher" target="_blank" rel="noopener noreferrer">دخول المدرّس التجريبي</a>}
        {mode.accounts?.includes("student") && <a className="button secondary" href="/#login-student" target="_blank" rel="noopener noreferrer">دخول الطالب التجريبي</a>}
        <a className="button secondary" href="/competition-material.txt" download>تنزيل مادة دورة الماء</a>
      </div>
      <p>للتوليد الحي، ارفع المادة التجريبية في صفحة المواد التعليمية وحدد «طلب توليد مباشر». اختبر المساعد من حساب الطالب ونزّل الحزمة المنشورة إلى مكتبة الدراسة.</p>
      <p>سجل طلبات المزوّدين السحابيين يتضمن {mode.requests?.ok ?? 0} طلبًا ناجحًا، و{mode.requests?.error ?? 0} طلبًا أخفق، و{mode.rejections ?? 0} سؤالًا رُفض تلقائيًا عند التحقق.</p>
      <h3>محتوى محفوظ من تشغيل فعلي</h3>
      <p>{snapshot.subject} · {snapshot.model} · {(snapshot.generation_ms / 1000).toFixed(1)} ثانية وقت النموذج المسجل</p>
      {snapshot.questions.map(question => <details key={question.text}>
        <summary>{question.text}</summary><p>{question.answer}</p><blockquote>{question.quote}</blockquote>
        <details><summary>المقطع الأصلي</summary><p>{question.source}</p></details>
      </details>)}
      <h3>توازن الامتحان المحفوظ</h3>
      <label>اختر النسخة
        <select value={version} onChange={event => setVersion(Number(event.target.value))}>
          {snapshot.exam.sizes.map((_, index) => <option key={index} value={index}>النسخة {index + 1}</option>)}
        </select>
      </label>
      <p>{snapshot.exam.versions} نسخ · {snapshot.exam.sizes[version]} سؤالاً في النسخة المختارة</p>
      <p>متوسط التداخل {Math.round(snapshot.exam.jaccard * 1000) / 10}٪</p>
      <ul>{Object.entries(snapshot.exam.balance[version] ?? {}).map(([topic, levels]) =>
        <li key={topic}>{topic} · {Object.entries(levels).map(([level, count]) => level + " " + count).join(" · ")}</li>)}</ul>
      <ul className="competition-overlap">
        {snapshot.exam.overlap[version]?.map((overlap, index) => index !== version &&
          <li key={index}>التداخل مع النسخة {index + 1} · {Math.round(overlap * 100)}٪ <meter min={0} max={1} value={overlap} aria-label={"التداخل مع النسخة " + (index + 1)} /></li>)}
      </ul>
      <details><summary>تلميح محفوظ من المساعد</summary><p>{snapshot.tutor.reply}</p>
        {snapshot.tutor.sources.map((source, index) => <blockquote key={index}>{source.quote}</blockquote>)}
      </details>
      <details><summary>بطاقات من الحزمة المحفوظة</summary>{snapshot.cards.map(card =>
        <article key={card.front}><strong>{card.front}</strong><p>{card.back}</p></article>)}</details>
      <details><summary>تجربة مطابقة الاقتباس بالمصدر المحفوظ</summary>
        {mode.citation_demo?.map(item => <p key={item.quote}>{item.valid ? "مطابق للمقطع" : "مرفوض، الاقتباس غير موجود في المقطع"} · {item.quote}</p>)}
      </details>
    </>}
  </section>;
}
