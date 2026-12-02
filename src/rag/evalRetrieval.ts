import { readFileSync } from "node:fs";
import { pool } from "../db.js";
import { search, type Mode } from "./search.js";

const rows = readFileSync(new URL("../../evals/retrieval.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l) as { q: string; source: string });

for (const mode of ["dense", "sparse", "hybrid"] as Mode[]) {
  let hits = 0;
  for (const r of rows) {
    const { hits: found } = await search(r.q, mode, 3);
    if (found.some((h) => h.source === r.source)) hits++;
    else console.log(`  [${mode}] missed: ${r.q}`);
  }
  console.log(`${mode.padEnd(7)} hit@3 = ${hits}/${rows.length}`);
}
await pool.end();
