import { api, ApiError, offlineStudyRecord, updateOfflineStudyRecord } from "./data";
import type { Reply, Tutor } from "./course-chat";

export type ChatMessage = Reply & Tutor & {
  id?: number; client_id?: string | null; query: string; created_at?: string; pending?: boolean; reconciled?: boolean;
  status?: "sending" | "sent" | "failed" | "stopped" | null; error?: string;
};
export type Thread = { id: string; title: string | null; deleted?: boolean; dirty?: string };
export const mainThread: Thread = { id: "main", title: null };

const indexKey = (owner: number, course: number) => owner + ":" + course + ":chat-threads";
const chatKey = (owner: number, course: number, thread: string) => owner + ":" + course + ":chat" + (thread === "main" ? "" : ":" + thread);
export const readThreads = async (owner: number, course: number) =>
  (await offlineStudyRecord<Thread[]>(indexKey(owner, course)))?.value ?? [mainThread];
export const readMessages = async (owner: number, course: number, thread: string) =>
  (await offlineStudyRecord<ChatMessage[]>(chatKey(owner, course, thread)))?.value ?? [];

export const messageKey = (row: ChatMessage) => row.client_id ?? (row.id ? "server:" + row.id : row.query + "|" + row.reply);
export function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]) {
  const indexed = new Map(existing.map((row) => [messageKey(row), row]));
  for (const row of incoming) {
    const key = messageKey(row);
    let prior = indexed.get(key);
    if (!prior && !row.client_id && row.id) {
      const legacy = [...indexed.entries()].find(([, item]) => !item.id && !item.client_id && item.query === row.query && item.reply === row.reply);
      if (legacy) { indexed.delete(legacy[0]); prior = legacy[1]; }
    }
    if (prior && (prior.pending || ((prior.status === "failed" || prior.status === "stopped") && row.status === "sending")) && row.status !== "sent") continue;
    indexed.set(key, { ...prior, ...row, pending: row.pending ?? false });
  }
  return [...indexed.values()].sort((a, b) => {
    if (a.id && b.id) return a.id - b.id;
    if (a.id || b.id) {
      const local = a.id ? b : a;
      if (local.status === "sending" || local.pending) return a.id ? -1 : 1;
    }
    return (a.created_at ?? "").localeCompare(b.created_at ?? "");
  });
}

export function writeMessage(owner: number, course: number, thread: string, message: ChatMessage) {
  return updateOfflineStudyRecord<ChatMessage[]>(chatKey(owner, course, thread), (rows) => {
    const list = (rows ?? []).filter((row) => messageKey(row) !== messageKey(message));
    const next = mergeMessages(list, [message]);
    return next.filter((row, index) => row.pending || row.status === "failed" || row.status === "stopped" || index >= next.length - 180);
  });
}

export function persistHistory(owner: number, course: number, thread: string, history: ChatMessage[]) {
  return updateOfflineStudyRecord<ChatMessage[]>(chatKey(owner, course, thread), (list) => {
    const merged = mergeMessages(list ?? [], history);
    return merged.filter((row, index) => row.pending || row.status === "failed" || row.status === "stopped" || index >= merged.length - 180);
  });
}

export async function changeThread(owner: number, course: number, id: string, title: string | null, deleted = false) {
  await updateOfflineStudyRecord<Thread[]>(indexKey(owner, course), (items) => [
    { id, title, deleted, dirty: crypto.randomUUID() }, ...(items ?? [mainThread]).filter((thread) => thread.id !== id),
  ]);
  if (deleted) await updateOfflineStudyRecord<ChatMessage[]>(chatKey(owner, course, id), () => []);
  return readThreads(owner, course);
}

export async function syncThreads(owner: number, course: number) {
  const base = "/courses/" + course + "/chat/threads";
  const initial = await readThreads(owner, course);
  const completed = new Set<string>();
  for (const thread of initial) {
    if (!thread.dirty) continue;
    if (thread.deleted) {
      await api(base + "/" + thread.id, "DELETE");
    } else {
      try {
        await api(base + "/" + thread.id, "PUT", { title: thread.title });
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
    }
    completed.add(thread.dirty);
  }
  const remote = await api<Thread[]>(base);
  for (const thread of remote.filter((item) => item.deleted)) {
    if (initial.some((local) => local.id === thread.id && !local.deleted)) {
      await updateOfflineStudyRecord<ChatMessage[]>(chatKey(owner, course, thread.id), () => []);
    }
  }
  await updateOfflineStudyRecord<Thread[]>(indexKey(owner, course), (current) => {
    const indexed = new Map(remote.map((thread) => [thread.id, thread]));
    for (const local of current ?? initial) {
      const server = indexed.get(local.id);
      if (server?.deleted) continue;
      if (local.dirty && !completed.has(local.dirty)) indexed.set(local.id, local);
    }
    return [...indexed.values()];
  });
  return readThreads(owner, course);
}

export async function syncPendingThread(owner: number, course: number, thread: string, cancelled: () => boolean) {
  const run = async () => {
    const history = await readMessages(owner, course, thread);
    for (const row of history.filter((item) => item.pending && item.status !== "sending")) {
      if (cancelled() || !navigator.onLine) return;
      const result = await api<Reply>("/courses/" + course + "/chat", "POST", {
        thread, query: row.query, client_id: row.client_id, learning_mode: row.learning_mode,
        hint_step: row.hint_step, attempt: row.attempt, tutor_concept: row.tutor_concept,
        ...(row.practice ? { offline_practice: row.practice.map((question) => question.digest) } : {}),
      });
      if (cancelled()) return;
      await writeMessage(owner, course, thread, {
        ...row, ...result, status: "sent", practice: result.practice, pending: false, reconciled: !!row.practice,
      });
    }
  };
  if (navigator.locks) return navigator.locks.request("manara-chat-sync:" + chatKey(owner, course, thread), { ifAvailable: true }, (lock) => lock ? run() : undefined);
  return run();
}

export async function syncOtherCourseChats(owner: number, courses: number[], cancelled: () => boolean) {
  for (const course of courses) {
    if (cancelled() || !navigator.onLine) return;
    // Only contact the server for other courses that have local changes.
    const local = await readThreads(owner, course);
    const histories = await Promise.all(local.filter((thread) => !thread.deleted).map(async (thread) => ({
      thread, pending: (await readMessages(owner, course, thread.id)).some((row) => row.pending),
    })));
    if (!local.some((thread) => thread.dirty) && !histories.some((row) => row.pending)) continue;
    const synced = await syncThreads(owner, course);
    for (const { thread, pending } of histories) {
      if (pending && synced.some((row) => row.id === thread.id && !row.deleted)) await syncPendingThread(owner, course, thread.id, cancelled);
    }
  }
}
