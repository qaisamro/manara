export type OnboardingStatus = "skipped" | "completed";

export type Profile = {
  user: { id: number; name: string; role: "admin" | "teacher" | "student"; onboarding_status?: OnboardingStatus | null };
  courses: Course[];
};
export type Course = { id: number; title: string; description: string };
export type Question = {
  id: number;
  text: string;
  topic: string;
  level: string;
  answer: string;
  kind: string;
  options: string;
  points?: number | null;
  status: string;
  page: number;
  source: string;
  quote: string;
  objective: string;
  explanation: string;
  misconception: string;
  demo: boolean;
  ai_generated?: boolean;
  provider: string | null;
  reviewed_at: string | null;
};
export type ExamKind = "open" | "true_false" | "mcq";
export type ExamListing = {
  id: number; title: string; is_active?: boolean; oral_ready?: boolean;
  scheduled_start_at?: number | null;
  submitted?: boolean; score?: number | null; review_available?: boolean;
};
export type CourseData = {
  exam_recipient_count?: number | null;
  course: Course;
  stats: {
    generated: number;
    approved: number;
    rejected: number;
    edited: number;
  } | null;
  materials: { id: number; title: string; topic: string; pages?: string }[];
  packs: {
    id: number;
    material_id: number;
    updated_at: string;
    published: boolean;
  }[];
  questions: Question[];
  audit: { id: number; action: string; created_at: string; details: string }[];
  ai: {
    id: number;
    provider: string;
    status: string;
    tokens: number | null;
    model: string | null;
    error: string | null;
  }[];
  exams: ExamListing[];
  exam_bank?: Record<ExamKind, number>;
};
export type Attempt = {
  oral_ready?: boolean;
  deadline: number;
  server_time: number;
  seconds_per_question: number;
  points: number;
  submitted: number | null;
  score: number | null;
  answers: Record<number, string>;
  questions: { id: number; text: string; kind: string; options: string[]; seconds: number; points: number }[];
};
export type Pack = {
  id: number;
  updated_at: string;
  content: {
    title: string;
    summary: string;
    terms: string[];
    cards: { front: string; back: string }[];
    practice: {
      text: string;
      answer: string;
      options: string[];
      explanation: string;
    }[];
  };
};
export type BookMetadata = { title: string; subject: string; courseTitle: string };

export type LocalPack = Pack & {
  book?: BookMetadata;
  key: string;
  owner: number;
  course: number;
  events: string[];
};
export function clearUnauthorizedSession(status: number, path: string) {
  if (status !== 401 || path === "/login") return;
  sessionStorage.removeItem("manara-token");
  sessionStorage.removeItem("manara-token-at");
  sessionStorage.removeItem("manara-profile");
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("manara-unauthorized"));
}

export function uploadForm<T>(path: string, form: FormData, progress: (value: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api" + path);
    request.responseType = "json";
    request.setRequestHeader("Accept", "application/json");
    const token = sessionStorage.getItem("manara-token");
    if (token) request.setRequestHeader("Authorization", "Bearer " + token);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100));
    });
    request.upload.addEventListener("load", () => progress(100));
    request.onload = () => {
      clearUnauthorizedSession(request.status, path);
      if (request.status >= 200 && request.status < 300) return resolve(request.response as T);
      const errors = Object.values(request.response?.errors ?? {}).flat();
      reject(new Error(errors[0] ?? request.response?.message
        ?? (request.status === 413 ? "The server rejected the file size (413)." : "تعذّر حفظ المادة. / Could not save material.")));
    };
    request.onerror = () => reject(new Error("تعذّر الاتصال بالخادم. / Could not connect to the server."));
    request.send(form);
  });
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  keepalive = false,
  responseType: "json" | "blob" = "json",
): Promise<T> {
  const token = sessionStorage.getItem("manara-token");
  const form = body instanceof FormData;
  // Hostinger strips JSON bodies on PATCH; use method override for PATCH.
  const actualMethod = method === "PATCH" ? "POST" : method;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(token ? { Authorization: "Bearer " + token } : {}),
    ...(body && !form ? { "Content-Type": "application/json" } : {}),
    ...(method === "PATCH" ? { "X-HTTP-Method-Override": "PATCH" } : {}),
  };
  const response = await fetch("/api" + path, {
    method: actualMethod,
    headers,
    body: form ? body : body ? JSON.stringify(body) : undefined,
    keepalive,
  });
  if (response.status === 204) return undefined as T;
  if (response.ok && responseType === "blob") return (await response.blob()) as T;
  const data = await response
    .json()
    .catch(() => ({ message: "تعذر الوصول إلى الخادم." }));
  clearUnauthorizedSession(response.status, path);
  if (!response.ok) throw new ApiError(data.message || "لم تكتمل العملية.", response.status);
  return data as T;
}
export function validateStudyPack(value: unknown, id: number): Pack | null {
  const pack = value as Partial<Pack> | null;
  const content = pack?.content;
  const isText = (text: unknown): text is string => typeof text === "string";
  if (pack?.id !== id || !isText(pack.updated_at) || !content
    || !isText(content.title) || !content.title.trim() || !isText(content.summary)
    || !Array.isArray(content.terms) || !content.terms.every(isText)
    || !Array.isArray(content.cards) || !content.cards.every((card) => card && isText(card.front) && isText(card.back))) {
    return null;
  }
  const practice = content.practice ?? [];
  if (!Array.isArray(practice) || !practice.every((item) => item
    && isText(item.text) && isText(item.answer) && isText(item.explanation)
    && Array.isArray(item.options) && item.options.every(isText) && item.options.includes(item.answer))) {
    return null;
  }
  return { id, updated_at: pack.updated_at, content: { ...content, practice } };
}

export function downloadStudyPack(path: string, id: number, signal: AbortSignal, progress: (value: number | null) => void): Promise<Pack> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    request.open("GET", "/api" + path);
    request.timeout = 60_000;
    request.responseType = "json";
    request.setRequestHeader("Accept", "application/json");
    const token = sessionStorage.getItem("manara-token");
    if (token) request.setRequestHeader("Authorization", "Bearer " + token);
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    request.onloadend = () => signal.removeEventListener("abort", abort);
    request.onprogress = (event) => progress(event.lengthComputable && event.total > 0
      ? Math.min(99, Math.floor(event.loaded / event.total * 100)) : null);
    request.onload = () => {
      clearUnauthorizedSession(request.status, path);
      if (request.status !== 200 || token !== sessionStorage.getItem("manara-token")) return reject(new Error("download"));
      const pack = validateStudyPack(request.response, id);
      if (pack) resolve(pack);
      else reject(new Error("integrity"));
    };
    request.onerror = request.ontimeout = () => reject(new Error("download"));
    request.onabort = () => reject(new DOMException("Download cancelled", "AbortError"));
    request.send();
  });
}

async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
  signal?: AbortSignal,
  storeName = "packs",
): Promise<T> {
  signal?.throwIfAborted();
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("manara-study", 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("packs")) request.result.createObjectStore("packs", { keyPath: "key" });
      request.result.createObjectStore("offline-study", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    signal?.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(storeName, mode);
      const abort = () => tx.abort();
      signal?.addEventListener("abort", abort, { once: true });
      let request: IDBRequest<T>;
      tx.oncomplete = () => {
        signal?.removeEventListener("abort", abort);
        resolve(request.result);
      };
      tx.onabort = () => {
        signal?.removeEventListener("abort", abort);
        reject(signal?.aborted ? signal.reason : tx.error ?? new Error("Storage transaction failed"));
      };
      try {
        request = operation(tx.objectStore(storeName));
      } catch (error) {
        signal?.removeEventListener("abort", abort);
        tx.abort();
        reject(error);
      }
    });
  } finally {
    database.close();
  }
}
export const localPacks = () =>
  transaction<LocalPack[]>("readonly", (store) => store.getAll());
export const localPack = (key: string) =>
  transaction<LocalPack | undefined>("readonly", (store) => store.get(key));
export const installPack = (pack: LocalPack, signal: AbortSignal = new AbortController().signal) =>
  transaction<LocalPack | undefined>("readwrite", (store) => {
    const existing = store.get(pack.key);
    existing.onsuccess = () => {
      if (!existing.result) store.add(pack);
    };
    return existing;
  }, signal);
export const deletePack = (key: string) =>
  transaction("readwrite", (store) => store.delete(key));
export const editPackEvents = (
  key: string,
  update: (events: string[]) => string[],
) =>
  transaction<LocalPack | undefined>("readwrite", (store) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const pack = request.result as LocalPack | undefined;
      if (pack) store.put({ ...pack, events: update(pack.events) });
    };
    return request;
  });
export const matches = (given: string, expected: string) =>
  given.trim() === expected.trim();

export function offlineStudyRecord<T>(key: string) {
  return transaction<{ key: string; value: T } | undefined>("readonly", (store) => store.get(key), undefined, "offline-study");
}
export function saveOfflineStudyRecord<T>(key: string, value: T) {
  return transaction("readwrite", (store) => store.put({ key, value }), undefined, "offline-study");
}
export function updateOfflineStudyRecord<T>(key: string, update: (current: T | undefined) => T) {
  return transaction<{ key: string; value: T } | undefined>("readwrite", (store) => {
    const request = store.get(key);
    request.onsuccess = () => store.put({ key, value: update(request.result?.value) });
    return request;
  }, undefined, "offline-study");
}


