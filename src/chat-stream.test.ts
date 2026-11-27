import { afterEach, expect, it, vi } from "vitest";
import { partialReply, streamChat } from "./chat-stream";

afterEach(() => vi.unstubAllGlobals());

it("delivers SSE text from network chunks before the final answer arrives", async () => {
  vi.stubGlobal("sessionStorage", { getItem: () => "token" });
  let producer!: ReadableStreamDefaultController<Uint8Array>;
  const fetcher = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) { producer = controller; },
  }), { headers: { "Content-Type": "text/event-stream" } }));
  vi.stubGlobal("fetch", fetcher);
  const events: string[] = [];
  let gotDelta!: () => void;
  const first = new Promise<void>((resolve) => { gotDelta = resolve; });
  const output = streamChat<{ reply: string }>("/courses/1", {}, new AbortController().signal, (kind, value) => {
    if (kind === "delta") { events.push(value.text); gotDelta(); }
  });
  await Promise.resolve();
  const frame = new TextEncoder().encode('event: delta\r\ndata: {"text":"مرحبا"}\r\n\r\n');
  producer.enqueue(frame.slice(0, 25));
  producer.enqueue(frame.slice(25));
  await first;
  expect(events).toEqual(["مرحبا"]);
  producer.enqueue(new TextEncoder().encode('event: done\ndata: {"reply":"مرحبا بك"}\n\n'));
  producer.close();
  await expect(output).resolves.toEqual({ reply: "مرحبا بك" });
});

it("cancels the reader and decodes JSON fragments without emitting incomplete escapes", async () => {
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  const cancel = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream({ cancel }), { headers: { "Content-Type": "text/event-stream" } })));
  const controller = new AbortController();
  const output = streamChat("/courses/1", {}, controller.signal, vi.fn());
  await Promise.resolve();
  controller.abort();
  await expect(output).rejects.toMatchObject({ name: "AbortError" });
  expect(cancel).toHaveBeenCalled();
  expect(partialReply('{"reply":"Hi \\u06')).toBeNull();
  expect(partialReply('{"reply":"Hi \\u0627')).toBe("Hi ا");
});
