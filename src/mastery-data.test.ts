import { expect, it } from "vitest";
import { summarize, type Fact } from "./mastery-data";

it("counts the latest response per question and does not promote repeated work into mastery", () => {
  const fact: Fact = { key: "a", concept: "SQL", at: 10, score: 1, weight: 1 };
  const repeat = { ...fact, at: 20, score: 0 };
  expect(summarize([fact, fact, fact, repeat], 20)).toMatchObject({ attempts: 4, distinct: 1, percent: null });
  const b = { ...fact, key: "b", at: 20 };
  const c = { ...fact, key: "c", at: 20 };
  expect(summarize([fact, repeat, b, c], 20)).toMatchObject({ percent: 67, state: "revision" });
  expect(summarize([fact, b, c], 20)).toMatchObject({ percent: 100, state: "mastered" });
  expect(summarize([repeat, { ...b, score: 0 }, { ...c, score: 0 }], 20)).toMatchObject({ percent: 0, state: "support" });
});
