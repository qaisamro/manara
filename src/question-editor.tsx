import { useState, type FormEvent } from "react";
import { api, type ExamKind, type Question } from "./data";

export const examKinds: Record<ExamKind, string> = {
  open: "إنشائي", true_false: "صح وخطأ", mcq: "اختيار من متعدد",
};

export const examLevels = {
  فهم: "سهل · فهم",
  تطبيق: "متوسط · تطبيق",
  تحليل: "صعب · تحليل",
};

export function QuestionEditor({ question, base, run, refresh, bank = false, onSaved }: {
  question: Question;
  base: string;
  run: (work: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  bank?: boolean;
  onSaved?: () => void;
}) {
  const [kind, setKind] = useState(question.kind as ExamKind);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const options = JSON.parse(question.options) as string[];
  const path = base + "/questions/" + question.id;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fields = new FormData(event.currentTarget);
    const status = submitter?.value || "approved";
    setSaving(true);
    run(async () => {
      try {
        if (status === "rejected") {
          await api(path, "PATCH", { status, reason: fields.get("reason") });
        } else {
          await api(path, "PATCH", {
            status, kind, text: fields.get("text"), answer: fields.get("answer"),
            topic: fields.get("topic"), level: fields.get("level"),
            points: fields.get("points") ? Number(fields.get("points")) : null,
            options: String(fields.get("options") ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
          });
        }
        onSaved?.();
        await refresh();
      } finally {
        setSaving(false);
      }
    });
  }

  return (
    <form onSubmit={save}>
      <label>السؤال<textarea name="text" required maxLength={2000} defaultValue={question.text} /></label>
      <div className="fields">
        <label>نوع السؤال
          <select value={kind} onChange={(event) => setKind(event.target.value as ExamKind)}>
            {Object.entries(examKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>المستوى
          <select name="level" defaultValue={question.level}>
            {Object.entries(examLevels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>الموضوع<input name="topic" required maxLength={80} defaultValue={question.topic} /></label>
        <label>علامة السؤال<input name="points" type="number" min="1" max="100" placeholder="علامة الاختبار الافتراضية" defaultValue={question.points ?? ""} /></label>
      </div>
      {kind !== "open" && <label>الخيارات، خيار في كل سطر
        <textarea key={kind} name="options" required defaultValue={kind === question.kind ? options.join("\n") : kind === "true_false" ? "صح\nخطأ" : ""} />
      </label>}
      <label>الإجابة الصحيحة<input name="answer" required maxLength={2000} defaultValue={question.answer} /></label>
      {!bank && <label>سبب الرفض<input name="reason" maxLength={1000} /></label>}
      <div className="actions">
        <button value="approved" disabled={saving}>{bank ? "حفظ التعديل" : "اعتماد التعديل"}</button>
        {!bank && <>
          <button value="draft" className="secondary" disabled={saving}>حفظ كمسودة</button>
          <button value="rejected" formNoValidate className="secondary" disabled={saving}>رفض</button>
        </>}
        {bank && <button type="button" className="secondary" disabled={saving} onClick={() => setConfirmDelete(true)}>حذف السؤال</button>}
      </div>
      {confirmDelete && <div className="card" role="group" aria-label="تأكيد حذف السؤال">
        <p>هل تريد حذف هذا السؤال من البنك؟ تبقى الاختبارات المرسلة ونتائجها محفوظة.</p>
        <div className="actions">
          <button type="button" disabled={saving} onClick={() => {
            setSaving(true);
            run(async () => {
              try {
                await api(path, "DELETE");
                setConfirmDelete(false);
                await refresh();
              } finally {
                setSaving(false);
              }
            });
          }}>تأكيد الحذف</button>
          <button type="button" className="secondary" disabled={saving} onClick={() => setConfirmDelete(false)}>إلغاء</button>
        </div>
      </div>}
    </form>
  );
}
