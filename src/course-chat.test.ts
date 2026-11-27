import { afterEach, expect, it, vi } from "vitest";
import { localReply, protectedMatch, signature } from "./course-chat";

afterEach(() => vi.unstubAllGlobals());

it("uses sketch similarity for reordered paraphrases without storing question text", async () => {
  const secret = await signature("Explain which command reads database tables for customer records", 2);
  const reworded = await signature("Which command fetches customer records from database tables?", 2);
  expect(Object.keys(secret)).toEqual(["digest", "sketch"]);
  expect(protectedMatch(reworded, [secret])).toBe(true);
  expect(protectedMatch(await signature("An HTTP server listens for new incoming connections", 2), [secret])).toBe(false);
});

it("extracts evidence offline without network calls", async () => {
  vi.stubGlobal("document", { body: { classList: { contains: () => false } } });
  const source = { id: 1, title: "Course", page: 2, text: "SELECT reads records from a database table." };
  const snapshot = { chunks: [source], registry: [], deadline: null };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const answer = await localReply("What does SELECT do?", 1, snapshot, [], true);
  expect(answer.mode).toBe("extractive");
  expect(answer.sources[0].quote).toBe(source.text);
  expect(fetch).not.toHaveBeenCalled();
  expect((await localReply("What is Jupiter?", 1, snapshot, [], true)).sources).toEqual([]);
});

it("retrieves English evidence for Arabic dialect, typos and section metadata offline", async () => {
  vi.stubGlobal("document", { body: { classList: { contains: () => false } } });
  const source = { id: 1, title: "Botany", page: 3, section: "Chapter 1",
    text: "Photosynthesis is the process by which plants convert light energy into chemical energy." };
  const snapshot = { chunks: [source], registry: [], deadline: null };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);

  const dialect = await localReply("كيف النبتة بتحول ضو الشمس لطاقة؟", 1, snapshot, [], true);
  expect(dialect.mode).toBe("extractive");
  expect(dialect.sources[0]).toMatchObject({ id: 1, section: "Chapter 1", page: 3, quote: source.text });
  expect((await localReply("What is fotosynthesis?", 1, snapshot, [], true)).sources[0].quote).toBe(source.text);
  expect((await localReply("ما تاريخ التمثيل الضوئي؟", 1, snapshot, [], true)).sources).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("respects a brief detail request in the local fallback", async () => {
  vi.stubGlobal("document", { body: { classList: { contains: () => false } } });
  const source = { id: 1, title: "Botany", page: 1,
    text: "Photosynthesis converts light energy. Plants store chemical energy. Tap roots anchor the plant." };
  const snapshot = { chunks: [source], registry: [], deadline: null };
  const answer = await localReply("باختصار كيف النبتة بتحول ضو الشمس لطاقة؟", 1, snapshot, [], true);
  expect(answer.reply).toBe("Photosynthesis converts light energy.");
  expect(answer.sources[0].quote).toBe("Photosynthesis converts light energy.");
});

it("guides from an installed book even without a cached course snapshot", async () => {
  vi.stubGlobal("document", { body: { classList: { contains: () => false } } });
  const book = {
    id: 1, owner: 3, course: 1, key: "3:1:1", updated_at: "2026-01-01", events: [],
    book: { title: "Queries", subject: "SQL", courseTitle: "Database systems" },
    content: { title: "Queries", summary: "SELECT reads records from a database table.", terms: [], cards: [], practice: [] },
  };
  const tutor = await localReply("How does SELECT work?", 1, undefined, [book], true, { learning_mode: "guided", hint_step: 2 });
  expect(tutor).toMatchObject({ hint: 2, concept: "SQL", mode: "extractive" });
  expect(tutor.reply).not.toContain("reads records");
  expect(tutor.sources[0].quote).toBeUndefined();
  expect(tutor.sources[0].page).toBe(0);
});
