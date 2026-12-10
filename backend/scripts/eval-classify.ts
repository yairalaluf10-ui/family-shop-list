import { readFileSync } from "node:fs";
import { classify } from "../src/domain/classify.js";

type Row = { name: string; category: string };
const rows: Row[] = JSON.parse(readFileSync(new URL("../test/classification-set.json", import.meta.url), "utf8"));
const wrong = rows.map((r) => ({ ...r, got: classify(r.name) })).filter((r) => r.got !== r.category);
const ok = rows.length - wrong.length;
console.log(`Classified correctly: ${ok} of ${rows.length} (${((ok / rows.length) * 100).toFixed(1)}%)`);
const toOther = wrong.filter((w) => w.got === "other").length;
console.log(`Wrong: ${wrong.length} (fell back to "other": ${toOther}, put in a wrong category: ${wrong.length - toOther})`);
for (const w of wrong) console.log(`  ${w.name}: expected ${w.category}, got ${w.got}`);
