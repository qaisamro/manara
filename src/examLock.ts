export const EXAM_EXIT_EVENT = "manara-exam-exited";
export const EXAM_FORCE_EXIT_EVENT = "manara-exam-exit";
export const EXAM_EXIT_KEY = "manara-exam-exit";
export const EXAM_EXIT_MESSAGE = "تم خروجك من الامتحان وتم تسليم امتحانك";

export function lockExam(): void {
  document.body.classList.add("exam-locked");
}

export function unlockExam(): void {
  document.body.classList.remove("exam-locked");
}

export function isExamLocked(): boolean {
  return document.body.classList.contains("exam-locked");
}

/** يُستخدم عند مغادرة الاختبار: يُرسل التنبيه ويحفظ أثر الخروج للعرض بعد إعادة التحميل. */
export function announceExamExit(): void {
  sessionStorage.setItem(EXAM_EXIT_KEY, "1");
  window.dispatchEvent(new Event(EXAM_EXIT_EVENT));
}
