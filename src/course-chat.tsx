import { type LocalPack } from "./data";
import { isExamLocked } from "./examLock";
import { summarize, type Fact, type MasteryData } from "./mastery-data";

type Chunk = { id: number; title: string; page: number; text: string; topic?: string; material_id?: number; filename?: string | null; section?: string | null };
type Fingerprint = { digest: string; sketch: string | null };
export type Snapshot = { chunks: Chunk[]; registry: Fingerprint[]; deadline: number | null; mastery?: MasteryData | null };
type Practice = { text: string; digest: string; title: string; page: number };
export type Reply = { reply: string; sources: (Omit<Chunk, "text"> & { quote?: string })[]; practice?: Practice[]; mode?: string; hint?: number; concept?: string; answered_at?: string };
export type Tutor = { learning_mode?: "guided" | "review"; hint_step?: number; attempt?: string; tutor_concept?: string };
const ignored = new Set("a an the of in from on is are what how does do work explain describe compare identifying identify with and or for can which choose use show true false about please does did are was were this that it its meaning means معني معنى المقصود تعريف عرّف عرف اعرف أفهم افهم فهمت بدي بدّي ابي أبي أبغى ابغى عايز عاوز باختصار مختصر بالتفصيل تفصيل خطوة خطوات مثال امثلة اعطيني اعطي عطني قارن لخص ملخص اشرح أشرح وضح فسر صح خطا اذكر ما ماذا كيف هل اي او في من الى علي على عن هو هي يكون التي الذي و ام".split(" "));
const concepts: Record<string, string> = { reads:"read", reading:"read", retrieves:"read", retrieve:"read", fetch:"read", fetches:"read",
  deletes:"delete", removes:"delete", remove:"delete", erase:"delete", updates:"update", modify:"update",
  "يقرأ":"قراءه","قراءه":"قراءه","يقرا":"قراءه","استرجاع":"قراءه","يسترجع":"قراءه","جلب":"قراءه",
  "يحذف":"حذف","ازاله":"حذف","يزيل":"حذف","يحدّث":"تحديث","يحدث":"تحديث","تعديل":"تحديث" };

/** Concept groups: aliases in Arabic/dialect/English and the canonical terms to search for. */
const conceptGroups: { aliases: string[]; canonical: string[] }[] = [
  { aliases: ["photosynthesis", "التمثيل الضوئي", "النبتة", "النبات", "النباتات", "ضو الشمس", "ضوء الشمس", "الطاقة الكيميائية", "بتحول", "بيحول", "يحول", "تحويل", "طاقة", "الضوء"],
    canonical: ["photosynthesis", "plants", "convert", "light", "energy", "chemical"] },
  { aliases: ["software engineering", "هندسة البرمجيات", "هندسة البرامج", "تطوير البرمجيات", "دورة حياة تطوير البرمجيات"],
    canonical: ["software", "engineering", "development"] },
  { aliases: ["database", "قواعد البيانات", "قاعدة البيانات"], canonical: ["database"] },
  { aliases: ["select", "read", "retrieve", "fetch", "استعلام", "قراءة البيانات", "جلب البيانات", "استرجاع البيانات"], canonical: ["select", "read", "database"] },
  { aliases: ["order by", "ترتيب الصفوف", "ترتيب نتائج الاستعلام"], canonical: ["order", "rows", "sort"] },
  { aliases: ["primary key", "المفتاح الأساسي"], canonical: ["primary", "key"] },
  { aliases: ["foreign key", "المفتاح الخارجي"], canonical: ["foreign", "key"] },
  { aliases: ["transaction", "المعاملات", "الذرية", "commit", "rollback"], canonical: ["transaction", "commit", "rollback"] },
  { aliases: ["machine learning", "تعلم الآلة", "التعلم الآلي"], canonical: ["machine", "learning"] },
  { aliases: ["algorithm", "الخوارزمية", "الخوارزميات"], canonical: ["algorithm"] },
  { aliases: ["operating system", "نظام التشغيل"], canonical: ["operating", "system"] },
  { aliases: ["network", "الشبكة", "الشبكات"], canonical: ["network"] },
];

const canonical = (text: string) => text.toLowerCase().replace(/[أإآىة]/g, (c) => ({أ:"ا",إ:"ا",آ:"ا",ى:"ي",ة:"ه"})[c]!)
  .replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const terms = (text: string) => canonical(text).split(" ").filter((word) => word && !ignored.has(word)).map((word) => {
  const stem = word.replace(/^ال(?=.{3})/u, "");
  return concepts[stem] ?? (/(?:ss|sis)$/.test(stem) ? stem : stem.replace(/s$/, ""));
});
async function hash(text: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (digit) => digit.toString(16).padStart(2, "0")).join("");
}

export async function signature(text: string, course: number): Promise<Fingerprint> {
  const words = [...new Set(terms(text).slice(0, 16))].sort();
  const pairs = await Promise.all(words.flatMap((left, i) => words.slice(i + 1)
    .map(async (right) => (await hash(course + "|" + left + "|" + right)).slice(0, 24))));
  const sketch = pairs.length < 3 ? null : Array.from({ length: 24 }, (_, i) => {
    let digit = 0;
    for (let bit = 0; bit < 4; bit++) {
      const ones = pairs.reduce((total, pair) => total + ((parseInt(pair[i], 16) >> bit) & 1), 0);
      if (ones > pairs.length / 2) digit |= 1 << bit;
    }
    return digit.toString(16);
  }).join("");
  return { digest: await hash(course + "|" + canonical(text)), sketch };
}

export function protectedMatch(value: Fingerprint, registry: Fingerprint[]) {
  const bits = [0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4];
  return registry.some((entry) => {
    if (value.digest === entry.digest) return true;
    if (!value.sketch || !entry.sketch) return false;
    let distance = 0;
    for (let i = 0; i < value.sketch.length; i++) {
      distance += bits[parseInt(value.sketch[i], 16) ^ parseInt(entry.sketch[i], 16)];
      if (distance > 22) return false;
    }
    return true;
  });
}

function editDistance(left: string, right: string): number {
  if (left === right) return 0;
  if (!left.length || !right.length) return Math.max(left.length, right.length);
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
        previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[right.length];
}

/** English typo tolerance without weakening short Arabic words. */
function keywordScore(keyword: string, token: string): number {
  if (keyword === token) return 1;
  if (!/^[a-z0-9]{5,}$/.test(keyword) || !/^[a-z0-9]{5,}$/.test(token)
    || Math.abs(keyword.length - token.length) > 2) return 0;
  return editDistance(keyword, token) <= 2 ? 0.6 : 0;
}

type Detail = "brief" | "detailed" | "steps" | "example" | "compare" | "beginner" | "summary" | "normal";
function detailOf(text: string): Detail {
  return /باختصار|اختصر|مختصر|in brief|briefly|keep it short|tl;?dr/iu.test(text) ? "brief"
    : /خطوة بخطوة|خطوات|بالترتيب|step by step|walk me through/iu.test(text) ? "steps"
    : /مثال|امثلة|أمثلة|example/iu.test(text) ? "example"
    : /قارن|مقارنة|الفرق بين|compare|versus|difference between/iu.test(text) ? "compare"
    : /كأني مبتدئ|كمبتدئ|مبتدئ|مبسط|بسيط|like i.m new|for beginners|simplify/iu.test(text) ? "beginner"
    : /لخص|ملخص|خلاصة|أهم النقاط|summarize|summary|key points/iu.test(text) ? "summary"
    : /بالتفصيل|تفصيل|شرح مفصل|in detail|elaborate|comprehensive/iu.test(text) ? "detailed"
    : "normal";
}

const isPractice = (text: string) => /اختبار|امتحان|اسئله تدريب|اسئلة تدريب|أسئلة تدريب|(?:ولّد|ولد|انشئ|أنشئ|اعطيني|اعطيني|سوّي|سوي).{0,25}(?:اسئلة|أسئلة)|\bquiz\b|practice (?:exam|test|questions)|(?:generate|create|make|give).{0,35}(?:exam|test|questions)/iu.test(text);
export const arabic = (text: string) => /\p{Script=Arabic}/u.test(text);
function lines(sources: Chunk[]) {
  return sources.flatMap((source) => source.text.split(/(?<=[.!؟?])\s+|\r?\n/u).map((text) => ({ source, text: text.trim() }))
    .filter((line) => line.text.length >= 18 && line.text.length <= 300));
}

function firstSentence(text: string): string {
  return text.split(/(?<=[.!؟?])\s+/u)[0] ?? text;
}

function formatAnswer(detail: Detail, selected: { text: string; source: Chunk }[], inArabic: boolean): string {
  const lead = inArabic
    ? { brief: "", steps: "الخطوات من المادة:", example: "من الأمثلة المذكورة في المادة:", summary: "ملخص من المادة:",
        beginner: "شرح مبسّط من المادة:", detailed: "من المادة:", compare: "من المادة:", normal: "" }[detail]
    : { brief: "", steps: "Steps from the material:", example: "Examples from the material:", summary: "Summary from the material:",
        beginner: "A simple explanation from the material:", detailed: "From the material:", compare: "From the material:", normal: "" }[detail];
  const body = detail === "steps"
    ? selected.map((item, index) => `${index + 1}. ${item.text}`).join("\n")
    : selected.map((item) => item.text).join("\n\n");
  return lead ? `${lead}\n\n${body}` : body;
}

export async function localReply(query: string, course: number, snapshot: Snapshot | undefined, packs: LocalPack[], student: boolean, tutor: Tutor = {}, evidence: Fact[] = [], live?: { signal: AbortSignal; delta: (text: string) => void; previous?: string }): Promise<Reply> {
  if (isExamLocked() || (snapshot?.deadline ?? 0) > Date.now() / 1000) {
    return { reply: arabic(query) ? "المساعد غير متاح أثناء محاولة امتحان نشطة." : "Course chat is unavailable during an active exam.", sources: [], mode: "blocked" };
  }
  const unpacked = packs.flatMap((p) => [p.content.summary, ...p.content.cards.map((card) => card.back)].map((text, i) => ({
    id: -(p.id * 1000 + i + 1), title: p.book?.title ?? p.content.title, page: 0, text, topic: p.book?.subject,
  })));
  const materials = [...(snapshot?.chunks ?? []), ...unpacked];
  const excerpts = lines(tutor.tutor_concept ? materials.filter((item) => item.topic === tutor.tutor_concept) : materials);
  const followUp = live?.previous && /^(?:why[?\s]*$|how so\b|(?:and )?(?:why|how|what) (?:does|did|is|would) (?:it|that)\b|وكيف|ولماذا|طيب|وماذا|ليش|شرح أكثر)(?:\s|[؟?]|$)/iu.test(query)
    ? query + " " + live.previous : query;

  // Expand dialect/formal Arabic aliases into the scientific/English terms used by source files.
  const folded = canonical(followUp);
  const baseKeywords = [...new Set(terms(followUp.replace(/(?:^|\s)(?:شو|شنو|ايش|إيش|يعني|بيشتغل|ازاي)(?=\s)/gu, " ")))];
  const expanded = new Set<string>();
  const coveredAliases = new Set<string>();
  for (const group of conceptGroups) {
    for (const alias of group.aliases) {
      const aliasTerms = [...new Set(terms(alias))];
      if (!aliasTerms.length || !aliasTerms.every((token) => folded.includes(token))) continue;
      aliasTerms.forEach((token) => coveredAliases.add(token));
      group.canonical.forEach((term) => terms(term).forEach((token) => expanded.add(token)));
    }
  }
  const keywords = [...new Set([...baseKeywords, ...expanded])];
  // Content words outside recognised concepts must still be present in the evidence.
  // Arabic clitics attach to content words, so compare both forms.
  const bare = (token: string) => /^\p{Script=Arabic}/u.test(token) ? token.replace(/^[لبكف](?=.{3})/u, "") : token;
  const uncovered = baseKeywords.filter((token) => !coveredAliases.has(token) && !coveredAliases.has(bare(token)));
  const ranked = excerpts.map((item) => {
    const tokens = [...new Set(terms(item.text))];
    const matched = new Set<string>();
    let score = 0;
    for (const keyword of keywords) {
      const value = Math.max(0, ...tokens.map((token) => keywordScore(keyword, token)));
      if (value > 0) { matched.add(keyword); score += value; }
    }
    const strict = uncovered.every((token) => matched.has(token) || matched.has(bare(token))
      || tokens.some((candidate) => keywordScore(token, candidate) > 0 || keywordScore(bare(token), candidate) > 0));
    return { ...item, score: strict ? score : 0, matched };
  }).sort((a, b) => b.score - a.score);
  if (student && isPractice(query)) {
    const practice: Practice[] = [];
    const seen = new Set<string>();
    if (snapshot) {
      for (const { text, source } of ranked.slice(0, 240)) {
        if (text.length < 32 || text.length > 235) continue;
        const original = await signature(text, course);
        if (seen.has(original.digest) || protectedMatch(original, snapshot.registry)) continue;
        seen.add(original.digest);
        const term = text.match(/\b[A-Z][A-Z0-9_]{2,}\b/u)?.[0] ?? text.match(/\p{L}{5,}/u)?.[0];
        if (!term) continue;
        const question = text.replace(term, "____");
        if (!(await protectedMatch(await signature(question, course), snapshot.registry))) {
          practice.push({ text: question, digest: original.digest, title: source.title, page: source.page });
        }
        if (practice.length === 5) break;
      }
    }
    return { reply: practice.length ? (arabic(query) ? "أسئلة تدريب من المواد المحلية" : "Practice from local materials")
      : (arabic(query) ? "المصادر المحلية أو سجل الحماية لا يكفيان لتوليد اختبار." : "Local sources or the protection index are insufficient for practice."),
      sources: [], practice };
  }
  const topicReview = tutor.tutor_concept && ["راجع معي مفهوم " + tutor.tutor_concept, "Review the concept " + tutor.tutor_concept].includes(query);
  const relevant = ranked.filter((item) => item.score > 0 && (topicReview || !!baseKeywords.length)).slice(0, 8);
  live?.signal.throwIfAborted();
  const answer = relevant[0];
  if (!answer) return { reply: arabic(query) ? "هذه المعلومة غير متوفرة في المواد المحلية." : "The local materials do not cover that question.", sources: [] };
  if (student && tutor.learning_mode === "guided" && !tutor.attempt) {
    const step = Math.min(3, tutor.hint_step ?? 1);
    const concept = answer.source.topic || answer.source.title;
    const state = summarize(evidence.filter((item) => item.concept === concept), Date.now() / 1000).state;
    const hints = arabic(query) ? [
      state === "mastered" ? "ما الشرط اللازم لتطبيق هذا المفهوم؟ ماذا يتغيّر إذا لم يتحقق؟" :
        "ابدأ بخطوة صغيرة. حدّد واحدًا من المعطيات ثم اكتب المطلوب بكلماتك.",
      "ارجع إلى المصدر واختر قاعدة واحدة تصل المعطيات بالمطلوب. لماذا تصلح لهذه الحالة؟",
      "جرّب القاعدة على مثال أبسط، ثم أرسل محاولتك وسبب اختيارك.",
    ] : [
      state === "mastered" ? "Which condition makes this concept applicable? What changes if it fails?" :
        "Take a small step. Identify one given fact and state the goal in your own words.",
      "Find one rule in the source that connects the given facts to the goal. Why does it apply?",
      "Try the rule on a simpler example, then send your attempt and explain your choice.",
    ];
    const { text: _, ...source } = answer.source;
    return { reply: (arabic(query) ? "المفهوم المرتبط: " : "Related concept: ") + concept + ". " + hints[step - 1],
      sources: [source], hint: step, concept, mode: "extractive" };
  }
  const detail = detailOf(query);
  let selected = relevant;
  if (detail === "brief") selected = [{ ...answer, text: firstSentence(answer.text) }];
  else if (["detailed", "steps", "compare", "summary"].includes(detail)) selected = relevant.slice(0, 3);
  else if (detail === "example") {
    const examples = relevant.filter((item) => /مثال|على سبيل المثال|for example|\be\.g\./iu.test(item.text));
    selected = (examples.length ? examples : relevant).slice(0, 2);
  }
  const review = tutor.attempt ? (arabic(query) ? "قارن محاولتك بالفقرة التالية وحدّد أين تتفق معها أو تختلف. " :
    "Compare your attempt with this passage and identify where they agree or differ. ") : "";
  return { reply: review + formatAnswer(detail, selected, arabic(query)),
    sources: selected.map(({ text, source }) => ({ ...source, quote: text })), mode: "extractive" };
}



