import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { z } from "zod";
import { checkPolicyAnswer } from "./checkPolicy.js";

const EvalCase = z.object({
  id: z.string().min(1),
  expected: z.boolean(),
  answer: z.string().min(1),
  passages: z.array(z.object({ source: z.string(), section: z.string(), text: z.string() })),
});

const { values } = parseArgs({
  options: { case: { type: "string" }, limit: { type: "string" } },
});
const limit = values.limit === undefined ? undefined : Number(values.limit);
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
  throw new Error("--limit must be a positive integer.");
}

const cases = readFileSync(new URL("../../evals/grounding.jsonl", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => EvalCase.parse(JSON.parse(line)));
const selected = cases.filter((item) => values.case === undefined || item.id === values.case)
  .slice(0, limit);
if (selected.length === 0) throw new Error("No evaluation cases selected.");

let correct = 0;
let falseApprovals = 0;
let falseRejections = 0;
let errors = 0;

for (const item of selected) {
  try {
    const result = await checkPolicyAnswer(item.answer, item.passages);
    const actual = result.supported;
    if (actual === item.expected) correct++;
    else if (actual) falseApprovals++;
    else falseRejections++;
    console.log(`${actual === item.expected ? "PASS" : "FAIL"} ${item.id}: expected=${item.expected} actual=${actual}${result.reason ? ` reason=${result.reason}` : ""}`);
  } catch (error) {
    errors++;
    console.error(`ERROR ${item.id}:`, error);
    break; // Avoid repeated API calls after a quota or service error.
  }
}

console.log(`\nCorrect: ${correct}/${selected.length}; false approvals: ${falseApprovals}; false rejections: ${falseRejections}; errors: ${errors}`);
if (correct !== selected.length) process.exitCode = 1;
