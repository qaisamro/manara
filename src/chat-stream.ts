import { ApiError, clearUnauthorizedSession } from "./data";

export async function readLines(response: Response, onLine: (line: string) => void, signal?: AbortSignal) {
  if (!response.body) throw new Error("لا تتوفر استجابة بث.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let remaining = "";
  const abort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", abort, { once: true });
  try {
    for (;;) {
      signal?.throwIfAborted();
      const part = await reader.read();
      signal?.throwIfAborted();
      remaining += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
      let end: number;
      while ((end = remaining.indexOf("\n")) >= 0) {
        onLine(remaining.slice(0, end).replace(/\r$/, ""));
        remaining = remaining.slice(end + 1);
      }
      if (remaining.length > 1_000_000) throw new Error("استجابة البث كبيرة جدًا.");
      if (part.done) break;
    }
    if (remaining) onLine(remaining.replace(/\r$/, ""));
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function streamChat<T>(base: string, payload: object, signal: AbortSignal, onEvent: (kind: string, value: any) => void): Promise<T> {
  const token = sessionStorage.getItem("manara-token");
  const response = await fetch("/api" + base + "/chat/stream", {
    method: "POST", signal, headers: {
      Accept: "application/json, text/event-stream", "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}),
    }, body: JSON.stringify(payload),
  });
  if (!response.ok) {
    clearUnauthorizedSession(response.status, base + "/chat/stream");
    const error = await response.json().catch(() => ({}));
    throw new ApiError(error.message ?? "تعذّر إرسال السؤال.", response.status);
  }
  if (!(response.headers.get("Content-Type") ?? "").includes("text/event-stream")) throw new Error("البث غير متاح من الخادم.");
  let event = "", data: string[] = [];
  let done: T | undefined;
  const dispatch = () => {
    if (!data.length) return;
    const value = JSON.parse(data.join("\n"));
    if (event === "failure") throw new ApiError(value.message, value.status);
    if (event === "done") done = value as T;
    else onEvent(event, value);
    event = "";
    data = [];
  };
  await readLines(response, (line) => {
    if (!line) dispatch();
    else if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }, signal);
  dispatch();
  if (done === undefined) throw new TypeError("انقطع بث الرد قبل اكتماله.");
  return done;
}

export function partialReply(json: string): string | null {
  const match = /"reply"\s*:\s*("(?:[^"\\]|\\.)*)/s.exec(json);
  if (!match) return null;
  try { return JSON.parse(match[1] + '"'); }
  catch { return null; }
}
