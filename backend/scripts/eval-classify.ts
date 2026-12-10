import { readFileSync } from "node:fs";
import { createOpenAIClassifier } from "../src/aiClassify.js";
import { OTHER } from "../src/domain/categories.js";
import { classify } from "../src/domain/classify.js";

// Usage: npm run eval:classify            dictionary only
//        OPENAI_API_KEY=... npm run eval:classify -- --ai    dictionary, then the AI for names it leaves as "other"
type Row = { name: string; category: string };
const rows: Row[] = JSON.parse(readFileSync(new URL("../test/classification-set.json", import.meta.url), "utf8"));
const withAi = process.argv.includes("--ai");
const key = process.env.OPENAI_API_KEY;
if (withAi && !key) throw new Error("--ai needs OPENAI_API_KEY in the environment");
const ai = withAi ? createOpenAIClassifier({ apiKey: key!, dailyLimit: 1000, timeoutMs: 15_000, ...(process.env.CLASSIFY_MODEL ? { model: process.env.CLASSIFY_MODEL } : {}), onFailure: (f) => console.error("ai failure", f) }) : null;

function report(label: string, got: Map<string, string>) {
  const wrong = rows.filter((r) => got.get(r.name) !== r.category);
  const ok = rows.length - wrong.length;
  const toOther = wrong.filter((w) => got.get(w.name) === OTHER).length;
  console.log(`${label}: ${ok} of ${rows.length} correct (${((ok / rows.length) * 100).toFixed(1)}%); wrong ${wrong.length} (as "other": ${toOther}, wrong category: ${wrong.length - toOther})`);
  return wrong;
}

const dict = new Map(rows.map((r) => [r.name, classify(r.name)]));
const dictWrong = report("Dictionary only", dict);
if (ai) {
  const both = new Map(dict);
  let calls = 0;
  for (const r of rows) {
    if (dict.get(r.name) !== OTHER) continue;
    calls++;
    both.set(r.name, (await ai(r.name)) ?? OTHER);
  }
  console.log(`AI calls made: ${calls}`);
  const wrong = report("Dictionary + AI", both);
  for (const w of wrong) console.log(`  ${w.name}: expected ${w.category}, got ${both.get(w.name)}`);
  const broke = rows.filter((r) => dict.get(r.name) === r.category && both.get(r.name) !== r.category);
  console.log(`Items the AI made worse than the dictionary: ${broke.length}`);
} else {
  for (const w of dictWrong) console.log(`  ${w.name}: expected ${w.category}, got ${dict.get(w.name)}`);
}
