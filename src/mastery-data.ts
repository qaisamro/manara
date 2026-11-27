import { api, ApiError, offlineStudyRecord, updateOfflineStudyRecord, type LocalPack } from "./data";

export const MASTERY_CHANGED = "manara-mastery-changed";
export type Fact = { concept: string; key: string; event?: string; at: number; weight: number; score: number; sequence?: number };
export type Concept = { name: string; materials: { id: number; title: string; pack: number | null }[] };
export type MasteryState = "mastered" | "revision" | "support" | "insufficient";
export type Measure = { percent: number | null; state: MasteryState; attempts: number; distinct: number; correct: number; incorrect: number; partial: number; last_at: number | null };
export type MasteryData = { course: { id: number; title: string }; generated_at: number; revision?: number; concepts: Concept[];
  facts?: Fact[]; overall?: number | null; measured_cells?: number;
  students?: { id: number; name: string; trend: number | null; cells: Record<string, Measure> }[] };
type PracticeRecord = { id: string; pack: number; concept: string; fingerprint: string; answer: string; at: number; correct: boolean };

const practiceKey = (owner: number, course: number) => owner + ":" + course + ":practice";
export const masteryKey = (owner: number, course: number) => owner + ":" + course + ":mastery";

export function cacheMastery(owner: number, course: number, snapshot: MasteryData) {
  return updateOfflineStudyRecord<MasteryData>(masteryKey(owner, course), (previous) =>
    !previous || (snapshot.revision ?? snapshot.generated_at * 1000) >= (previous.revision ?? previous.generated_at * 1000)
      ? snapshot : previous);
}

export function summarize(facts: Fact[], now: number): Measure {
  const ordered = [...facts].sort((a, b) => a.at - b.at || (a.sequence ?? 0) - (b.sequence ?? 0));
  const distinct = new Map(ordered.map((fact) => [fact.key, fact]));
  let weight = 0, points = 0, correct = 0, partial = 0;
  for (const fact of distinct.values()) {
    const current = fact.weight * (.5 + .5 * .5 ** (Math.max(0, now - fact.at) / (30 * 86400)));
    weight += current;
    points += current * fact.score;
  }
  for (const fact of facts) {
    if (fact.score >= 1) correct++;
    else if (fact.score > 0) partial++;
  }
  const percent = distinct.size >= 3 && weight ? Math.round(100 * points / weight) : null;
  return { percent, state: percent === null ? "insufficient" : percent >= 80 ? "mastered" : percent >= 55 ? "revision" : "support",
    attempts: facts.length, distinct: distinct.size, correct, partial, incorrect: facts.length - correct - partial, last_at: ordered.at(-1)?.at ?? null };
}

export async function recordPractice(book: LocalPack, text: string, answer: string, correct: boolean) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const fingerprint = [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const cached = book.book?.subject ? undefined : await offlineStudyRecord<MasteryData>(masteryKey(book.owner, book.course));
  const concept = book.book?.subject ?? cached?.value.concepts.find((item) => item.materials.some((material) => material.pack === book.id))?.name ?? "";
  const record = { id: crypto.randomUUID(), pack: book.id, concept, fingerprint,
    answer, correct, at: Math.floor(Date.now() / 1000) };
  await updateOfflineStudyRecord<PracticeRecord[]>(practiceKey(book.owner, book.course), (rows) => [...(rows ?? []), record]);
  window.dispatchEvent(new Event(MASTERY_CHANGED));
  return record.id;
}

export async function cachedMastery(owner: number, course: number) {
  const [cached, journal, stale] = await Promise.all([
    offlineStudyRecord<MasteryData>(masteryKey(owner, course)),
    offlineStudyRecord<PracticeRecord[]>(practiceKey(owner, course)),
    offlineStudyRecord<number>(practiceKey(owner, course) + ":unavailable"),
  ]);
  const facts = cached?.value.facts ?? [];
  const synced = new Set(facts.map((item) => item.event));
  const pending = (journal?.value ?? []).filter((r) => !synced.has(r.id));
  return { data: cached?.value, pending: pending.map((record): Fact => ({
    concept: record.concept, key: "p:" + record.fingerprint, event: record.id, at: record.at, weight: .75, score: Number(record.correct),
  })), unavailable: stale?.value ?? 0 };
}

export async function fetchMastery(owner: number, course: number, student: boolean) {
  const data = await api<MasteryData>("/courses/" + course + "/mastery");
  if (student) await cacheMastery(owner, course, data).catch(() => {});
  return data;
}

export async function syncPractice(owner: number, courses: number[], alive: () => boolean) {
  const sync = async () => {
    for (const course of courses) {
      if (!alive() || !navigator.onLine) return;
      const key = practiceKey(owner, course);
      const pending = (await offlineStudyRecord<PracticeRecord[]>(key))?.value ?? [];
      const acknowledged = new Set<string>();
      let unavailable = 0;
      for (const pack of new Set(pending.map((item) => item.pack))) {
        const rows = pending.filter((item) => item.pack === pack);
        for (let i = 0; i < rows.length; i += 100) {
          if (!alive() || !navigator.onLine) return;
          const practice = rows.slice(i, i + 100).map(({ id, fingerprint, answer, at }) => ({ id, fingerprint, answer, at }));
          try {
            const result = await api<{ accepted: string[]; unavailable: string[] }>(
              "/courses/" + course + "/packs/" + pack + "/progress", "POST", { practice },
            );
            for (const id of [...result.accepted, ...result.unavailable]) acknowledged.add(id);
            unavailable += result.unavailable.length;
          } catch (problem) {
            if (!(problem instanceof ApiError) || problem.status !== 404) throw problem;
            for (const row of practice) acknowledged.add(row.id);
            unavailable += practice.length;
          }
        }
      }
      if (acknowledged.size && alive()) {
        const snapshot = await api<MasteryData>("/courses/" + course + "/mastery");
        await cacheMastery(owner, course, snapshot);
        if (unavailable) await updateOfflineStudyRecord<number>(key + ":unavailable", (count) => (count ?? 0) + unavailable);
        await updateOfflineStudyRecord<PracticeRecord[]>(key, (rows) => (rows ?? []).filter((item) => !acknowledged.has(item.id)));
        window.dispatchEvent(new Event(MASTERY_CHANGED));
      }
    }
  };
  if (navigator.locks) return navigator.locks.request("manara-practice:" + owner, { ifAvailable: true }, (lock) => lock ? sync() : undefined);
  return sync();
}
