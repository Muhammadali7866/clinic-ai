import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Content } from "@google/genai";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";

const BaseCase = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  expectedTool: z.string().min(1),
});
const EvalCase = z.discriminatedUnion("kind", [
  BaseCase.extend({ kind: z.literal("doctor"), expectedNames: z.array(z.string().min(1)).min(1) }),
  BaseCase.extend({
    kind: z.literal("policy"),
    expectedSource: z.string().min(1),
    requiredAnswerPattern: z.string().min(1),
  }),
]);

const cases = readFileSync(new URL("../evals/agent.jsonl", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => EvalCase.parse(JSON.parse(line)));

let passed = 0;
try {
  const { rows: [database] } = await pool.query<{
    name: string;
    doctors: string | null;
    patients: string | null;
    audit_log: string | null;
    chunks: string | null;
  }>(`SELECT current_database() AS name,
            to_regclass('public.doctors')::text AS doctors,
            to_regclass('public.patients')::text AS patients,
            to_regclass('public.audit_log')::text AS audit_log,
            to_regclass('public.chunks')::text AS chunks`);
  if (!database?.doctors || !database.patients || !database.audit_log) {
    throw new Error(`Database ${database?.name ?? "unknown"} is missing clinic tables. Set DATABASE_URL to your disposable test database and run npm run migrate there before evaluating.`);
  }
  const { rows: [patient] } = await pool.query("SELECT id FROM patients WHERE id = 1");
  if (!patient) throw new Error("Demo patient 1 is missing. Prepare your disposable test database with npm run migrate.");
  if (cases.some((testCase) => testCase.kind === "policy")) {
    if (!database.chunks) throw new Error("Policy document chunks are missing. Run npm run ingest on your disposable test database before evaluating.");
    const { rows: [chunkCount] } = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM chunks");
    if (Number(chunkCount?.count ?? 0) === 0) throw new Error("Policy document chunks are empty. Run npm run ingest before evaluating.");
  }

  for (const testCase of cases) {
    const ctx = { userId: 1, sessionId: randomUUID() }; // Seeded demo patient.
    const history: Content[] = [{ role: "user", parts: [{ text: testCase.question }] }];
    const result = await runAgent(ctx, history);
    const checks = [{ label: `called ${testCase.expectedTool}`, passed: result.toolCalls.includes(testCase.expectedTool) }];
    if (testCase.kind === "doctor") {
      for (const name of testCase.expectedNames) {
        checks.push({ label: `named ${name}`, passed: result.text.toLowerCase().includes(name.toLowerCase()) });
      }
    } else {
      checks.push({ label: `retrieved ${testCase.expectedSource}`, passed: result.policyPassages.some((passage) => passage.source === testCase.expectedSource) });
      checks.push({ label: `cited ${testCase.expectedSource}`, passed: result.text.includes(`[${testCase.expectedSource}]`) });
      checks.push({ label: "stated refund timing", passed: new RegExp(testCase.requiredAnswerPattern, "i").test(result.text) });
      checks.push({ label: "grounding check passed", passed: result.policyCheck === "supported" || result.policyCheck === "corrected" });
    }
    const ok = checks.every((check) => check.passed);
    if (ok) passed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${testCase.id}`);
    console.log(`  tools: ${result.toolCalls.join(", ") || "none"}`);
    console.log(`  answer: ${result.text}`);
    console.log(`  steps: ${result.steps}; input tokens: ${result.inputTokens}; output tokens: ${result.outputTokens}`);
    for (const check of checks.filter((item) => !item.passed)) console.log(`  failed check: ${check.label}`);
  }
  console.log(`\nPassed: ${passed}/${cases.length}`);
  if (passed !== cases.length) process.exitCode = 1;
} finally {
  await pool.end();
}
