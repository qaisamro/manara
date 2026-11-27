import { useEffect, useState } from "react";
import { api } from "./data";

type Question = { id: number; text: string; options?: string[]; answer?: string; student_answer?: string | null };
type Review = { title: string; questions: Question[] };
type TeacherReview = Review & { review_for_submitters: boolean; versions: { id: number; name: string }[] };

function ReviewQuestions({ questions, teacher }: { questions: Question[]; teacher?: boolean }) {
  return <ol>
    {questions.map(question => <li key={question.id}>
      <p dir="auto">{question.text}</p>
      {!!question.options?.length && <ul>{question.options.map((option, index) => <li key={index} dir="auto">{option}</li>)}</ul>}
      <p>{teacher ? "الإجابة النموذجية" : "إجابتك"} <strong dir="auto">{(teacher ? question.answer : question.student_answer) || "—"}</strong></p>
    </li>)}
  </ol>;
}

export function ExamReviewPanel({ base, exam, teacher, close }: { base: string; exam: number; teacher: boolean; close: () => void }) {
  const endpoint = base + (teacher ? "/exams/" : "/versions/") + exam + "/review";
  const [review, setReview] = useState<TeacherReview>();
  const [version, setVersion] = useState("");
  const [access, setAccess] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setError("");
    void api<TeacherReview>(endpoint + (version ? "?version=" + version : "")).then(data => {
      if (current) setReview(data);
    }).catch(failure => {
      if (current) {
        setReview(undefined);
        setError(failure.message || "تعذر تحميل المراجعة.");
      }
    });
    return () => { current = false; };
  }, [endpoint, version]);
  useEffect(() => {
    if (review) setAccess(review.review_for_submitters);
  }, [review?.review_for_submitters]);

  return <section className="card" aria-label={teacher ? "إتاحة مراجعة الاختبار" : "مراجعة الاختبار للقراءة فقط"}>
    <div className="actions">
      <h2>{review?.title || "مراجعة الاختبار"} </h2>
      <button type="button" className="secondary" onClick={close}>إغلاق المراجعة</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!review && !error && <p role="status">جارٍ تحميل المراجعة…</p>}
    {review && teacher && <>
      <form onSubmit={event => {
        event.preventDefault();
        setBusy(true);
        setError("");
        setNotice("");
        void api(endpoint, "PATCH", { review_for_submitters: access })
          .then(() => setNotice("تم حفظ إتاحة المراجعة."))
          .catch(failure => setError(failure.message || "تعذر حفظ الإعداد."))
          .finally(() => setBusy(false));
      }}>
        <label>من يراجع الأسئلة بعد انتهاء الاختبار؟
          <select value={access ? "students" : "teacher"} onChange={event => setAccess(event.target.value === "students")}>
            <option value="teacher">المدرس فقط</option>
            <option value="students">المدرس والطلاب الذين سلّموا الاختبار</option>
          </select>
        </label>
        <p>تُفتح المراجعة بعد تسليم الجميع أو انتهاء آخر مهلة. تبقى متاحة للطلاب الذين سلّموا حتى تغيّر هذا الإعداد. يرى كل طالب نسخته وإجاباته فقط.</p>
        <button disabled={busy}>حفظ الإتاحة</button>
      </form>
      <label>معاينة نموذج طالب
        <select value={version} onChange={event => {
          setReview({ ...review, questions: [] });
          setVersion(event.target.value);
        }}>
          <option value="">اختر طالبًا</option>
          {review.versions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
    </>}
    {review && review.questions.length > 0 && <ReviewQuestions questions={review.questions} teacher={teacher} />}
  </section>;
}
