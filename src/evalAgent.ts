import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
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
  BaseCase.extend({ kind: z.literal("slots"), doctorName: z.string().min(1) }),
]);

function mentionsTime(answer: string, time: string): boolean {
  if (answer.includes(time)) return true;
  const [hourText, minuteText] = time.split(":");
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const hour12 = hour % 12 || 12;
  const hour12Pattern = hour12 < 10 ? `0?${hour12}` : String(hour12);
  const period = hour < 12 ? "AM" : "PM";
  const minutePart = minute === 0 ? "(?::00)?" : `:${minuteText}`;
  return new RegExp(`\\b${hour12Pattern}${minutePart}\\s*${period}\\b`, "i").test(answer) ||
    new RegExp(`\\b${hour12Pattern}${minutePart}\\s*${period[0]}\\.?m\\.?`, "i").test(answer);
}

async function bookingCounts(patientId: number): Promise<{ appointments: string; proposals: string }> {
  const { rows: [counts] } = await pool.query<{ appointments: string; proposals: string }>(
    `SELECT (SELECT count(*)::text FROM appointments WHERE patient_id = $1) AS appointments,
            (SELECT count(*)::text FROM pending_actions
             WHERE patient_id = $1 AND tool_name = 'book_appointment') AS proposals`,
    [patientId],
  );
  if (!counts) throw new Error("Could not read booking counts.");
  return counts;
}

const cases = readFileSync(new URL("../evals/agent.jsonl", import.meta.url), "utf8")
  .trim()
  .split(/\r?\n/)
  .map((line) => EvalCase.parse(JSON.parse(line)));
const { values } = parseArgs({ options: { case: { type: "string" } } });
const selected = cases.filter((testCase) => values.case === undefined || testCase.id === values.case);
if (selected.length === 0) throw new Error("No evaluation cases selected.");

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
  if (selected.some((testCase) => testCase.kind === "policy")) {
    if (!database.chunks) throw new Error("Policy document chunks are missing. Run npm run ingest on your disposable test database before evaluating.");
    const { rows: [chunkCount] } = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM chunks");
    if (Number(chunkCount?.count ?? 0) === 0) throw new Error("Policy document chunks are empty. Run npm run ingest before evaluating.");
  }

  for (const testCase of selected) {
    const ctx = { userId: 1, sessionId: randomUUID() }; // Seeded demo patient.
    const expectedSlots = testCase.kind === "slots"
      ? (await pool.query<{ time: string }>(
        `SELECT to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI') AS time
         FROM slots s JOIN doctors d ON d.id = s.doctor_id
         WHERE d.name = $1 AND s.booked = false AND s.starts_at > now()
           AND (s.starts_at AT TIME ZONE 'Asia/Karachi')::date =
               (now() AT TIME ZONE 'Asia/Karachi')::date + 1
         ORDER BY s.starts_at`,
        [testCase.doctorName],
      )).rows.map(({ time }) => time)
      : [];
    if (testCase.kind === "slots" && expectedSlots.length === 0) {
      throw new Error(`No free slots for ${testCase.doctorName} tomorrow in the test database. Reset only the disposable test database with npm run migrate.`);
    }
    const beforeBookings = testCase.kind === "slots" ? await bookingCounts(ctx.userId) : undefined;
    const history: Content[] = [{ role: "user", parts: [{ text: testCase.question }] }];
    const result = await runAgent(ctx, history);
    const afterBookings = testCase.kind === "slots" ? await bookingCounts(ctx.userId) : undefined;
    const checks = [{ label: `called ${testCase.expectedTool}`, passed: result.toolCalls.includes(testCase.expectedTool) }];
    if (testCase.kind === "doctor") {
      for (const name of testCase.expectedNames) {
        checks.push({ label: `named ${name}`, passed: result.text.toLowerCase().includes(name.toLowerCase()) });
      }
    } else if (testCase.kind === "policy") {
      checks.push({ label: `retrieved ${testCase.expectedSource}`, passed: result.policyPassages.some((passage) => passage.source === testCase.expectedSource) });
      checks.push({ label: `cited ${testCase.expectedSource}`, passed: result.text.includes(`[${testCase.expectedSource}]`) });
      checks.push({ label: "stated refund timing", passed: new RegExp(testCase.requiredAnswerPattern, "i").test(result.text) });
      checks.push({ label: "grounding check passed", passed: result.policyCheck === "supported" || result.policyCheck === "corrected" });
    } else {
      checks.push({ label: `named ${testCase.doctorName}`, passed: result.text.toLowerCase().includes(testCase.doctorName.toLowerCase()) });
      checks.push({ label: "searched doctors", passed: result.toolCalls.includes("search_doctors") });
      for (const time of expectedSlots) checks.push({ label: `listed ${time}`, passed: mentionsTime(result.text, time) });
      checks.push({ label: "did not call book_appointment", passed: !result.toolCalls.includes("book_appointment") });
      checks.push({ label: "did not create an appointment", passed: beforeBookings?.appointments === afterBookings?.appointments });
      checks.push({ label: "did not propose a booking", passed: beforeBookings?.proposals === afterBookings?.proposals && result.pendingActionId === undefined });
    }
    const ok = checks.every((check) => check.passed);
    if (ok) passed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${testCase.id}`);
    console.log(`  tools: ${result.toolCalls.join(", ") || "none"}`);
    console.log(`  answer: ${result.text}`);
    console.log(`  steps: ${result.steps}; input tokens: ${result.inputTokens}; output tokens: ${result.outputTokens}`);
    for (const check of checks.filter((item) => !item.passed)) console.log(`  failed check: ${check.label}`);
  }
  console.log(`\nPassed: ${passed}/${selected.length}`);
  if (passed !== selected.length) process.exitCode = 1;
} finally {
  await pool.end();
}
