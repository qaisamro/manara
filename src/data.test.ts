import { describe, it, expect } from "vitest";
import { matches, validateStudyPack } from "./data";
describe("تصحيح التدريبات محليًا", () => {
  it("يتجاهل المسافات المحيطة", () =>
    expect(matches(" SELECT ", "SELECT")).toBe(true));
  it("يميز الخيارات المختلفة", () =>
    expect(matches("UPDATE", "SELECT")).toBe(false));
});

describe("study book download integrity", () => {
  const old = {
    id: 12,
    updated_at: "2026-11-27 12:00:00",
    content: { title: "Databases", summary: "Tables", terms: [], cards: [{ front: "Q", back: "A" }] },
  };

  it("accepts a complete older book without exercises", () => {
    expect(validateStudyPack(old, 12)?.content.practice).toEqual([]);
  });

  it("rejects malformed, incomplete, or mismatched downloads", () => {
    expect(validateStudyPack(old, 13)).toBeNull();
    expect(validateStudyPack({ ...old, content: { ...old.content, cards: [{}] } }, 12)).toBeNull();
    expect(validateStudyPack(null, 12)).toBeNull();
    const invalid = { ...old, content: { ...old.content, practice: [
      { text: "Pick one", answer: "missing", options: ["existing"], explanation: "Reason" },
    ] } };
    expect(validateStudyPack(invalid, 12)).toBeNull();
  });
});
