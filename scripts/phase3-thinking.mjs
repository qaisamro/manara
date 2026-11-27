import { writeFile } from "node:fs/promises";

const url = "http://127.0.0.1:11434/api/generate";
const rows = [];
const configuration = {
  model: "qwen3:1.7b", stream: false, keep_alive: "20m",
  system: "اكتب جملة عربية واحدة مستندة إلى النص. أخرج كائن JSON بالحقل answer فقط.",
  prompt: "المصدر: تحول أشعة الشمس بعض مياه البحر إلى بخار. السؤال: ما مصدر الحرارة؟",
  format: {type:"object",required:["answer"],additionalProperties:false,properties:{answer:{type:"string"}}},
  options: {num_predict: 128, num_ctx: 3072, temperature: 0, seed: 42},
};
for (const think of [false, true, false]) {
  const start = performance.now();
  try {
    const response = await fetch(url, {
      method:"POST", headers:{"content-type":"application/json"},
      body:JSON.stringify({...configuration, think}), signal:AbortSignal.timeout(65000),
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const result = await response.json();
    rows.push({think, milliseconds:Math.round(performance.now()-start), response:result.response,
      reasoningCharacters:result.thinking?.length ?? 0, tokens:result.eval_count,
      loadMs:(result.load_duration ?? 0)/1e6, stop:result.done_reason});
  } catch (error) {
    rows.push({think, milliseconds:Math.round(performance.now()-start), error:error.message});
  }
}
await writeFile(new URL("../.tools/phase3-thinking.json", import.meta.url), JSON.stringify(rows,null,2));
console.log(rows);
