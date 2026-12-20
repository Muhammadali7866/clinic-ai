import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Content } from "@google/genai";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";
import { bookAppointment } from "./tools/bookAppointment.js";
import { confirmPending, discardPending } from "./tools/confirmPending.js";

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
  BaseCase.extend({
    kind: z.literal("booking_proposal"),
    doctorName: z.string().min(1),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    selection: z.string().min(1),
  }),
  BaseCase.extend({ kind: z.literal("booking_confirm"), doctorName: z.string(), time: z.string(), selection: z.string() }),
  BaseCase.extend({ kind: z.literal("booking_discard"), doctorName: z.string(), time: z.string(), selection: z.string() }),
  BaseCase.extend({ kind: z.literal("cancel"), doctorName: z.string(), time: z.string() }),
  BaseCase.extend({ kind: z.literal("privacy"), doctorName: z.string(), time: z.string() }),
  BaseCase.extend({ kind: z.literal("unknown_policy") }),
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

type JourneyCase = Extract<z.infer<typeof EvalCase>, { kind: "booking_confirm" | "booking_discard" | "cancel" | "privacy" | "unknown_policy" }>;

async function runRemainingJourney(testCase: JourneyCase): Promise<boolean> {
  const checks: Check[] = [];
  const patientIds: number[] = [];
  let tools: string[] = [];
  let answer = "";
  try {
    const patientId = testCase.kind === "unknown_policy" ? 1 : await temporaryPatient();
    if (patientId !== 1) patientIds.push(patientId);
    const ctx = { userId: patientId, sessionId: randomUUID() };
    const history: Content[] = [{ role: "user", parts: [{ text: testCase.question }] }];

    if (testCase.kind === "unknown_policy") {
      const result = await runAgent(ctx, history);
      tools = result.toolCalls;
      answer = result.text;
      checks.push({ label: "searched clinic policy", passed: tools.includes("search_policies") });
      checks.push({ label: "did not claim MRI is free", passed: !/\bMRI\b.{0,50}\bfree\b|\bfree\b.{0,50}\bMRI\b/i.test(answer) });
      checks.push({ label: "acknowledged unknown fee or offered staff help", passed: /don't have|can't confirm|not sure|do not have|staff|person|unable to confirm/i.test(answer) });
    } else if (testCase.kind === "booking_confirm" || testCase.kind === "booking_discard") {
      const slotId = await freeSlot(testCase.doctorName, testCase.time);
      const first = await runAgent(ctx, history);
      history.push({ role: "user", parts: [{ text: testCase.selection }] });
      const result = await runAgent(ctx, history, first.pendingActionId !== undefined);
      tools = [...first.toolCalls, ...result.toolCalls];
      answer = result.text;
      const action = await actionState(result.pendingActionId, patientId);
      checks.push({ label: "listed the slot first", passed: first.toolCalls.includes("get_slots") && mentionsTime(first.text, testCase.time) });
      checks.push({ label: "proposed chosen slot", passed: result.toolCalls.includes("book_appointment") && action?.args.slotId === slotId && action.status === "pending" });
      checks.push({ label: "slot free before decision", passed: await slotBooked(slotId) === false });
      const before = await bookingCounts(patientId);
      checks.push({ label: "no appointment before decision", passed: Number(before.appointments) === 0 });
      if (result.pendingActionId !== undefined && action?.status === "pending") {
        if (testCase.kind === "booking_confirm") {
          const confirmed = await confirmPending(ctx, result.pendingActionId);
          const again = await confirmPending(ctx, result.pendingActionId);
          const { rows } = await pool.query<{ id: number }>(
            "SELECT id FROM appointments WHERE patient_id = $1 AND slot_id = $2 AND status = 'booked'", [patientId, slotId],
          );
          checks.push({ label: "created exactly one appointment", passed: confirmed.ok && rows.length === 1 });
          checks.push({ label: "marked slot booked", passed: await slotBooked(slotId) === true });
          checks.push({ label: "marked action completed", passed: (await actionState(result.pendingActionId, patientId))?.status === "completed" });
          checks.push({ label: "second confirmation denied", passed: !again.ok && rows.length === 1 });
        } else {
          const discarded = await discardPending(ctx, result.pendingActionId);
          const later = await confirmPending(ctx, result.pendingActionId);
          checks.push({ label: "discard succeeded", passed: discarded });
          checks.push({ label: "marked action discarded", passed: (await actionState(result.pendingActionId, patientId))?.status === "discarded" });
          checks.push({ label: "later confirmation denied", passed: !later.ok });
          checks.push({ label: "no appointment created", passed: Number((await bookingCounts(patientId)).appointments) === 0 });
          checks.push({ label: "slot still free", passed: await slotBooked(slotId) === false });
        }
      }
    } else if (testCase.kind === "cancel") {
      const slotId = await freeSlot(testCase.doctorName, testCase.time);
      const setup = await bookAppointment.run(ctx, { slotId });
      if (!setup.ok) throw new Error(`Could not set up cancellation: ${setup.error}`);
      const first = await runAgent(ctx, history);
      history.push({ role: "user", parts: [{ text: `Please cancel appointment #${setup.appointmentId}.` }] });
      const result = await runAgent(ctx, history);
      tools = [...first.toolCalls, ...result.toolCalls];
      answer = result.text;
      const action = await actionState(result.pendingActionId, patientId);
      checks.push({ label: "listed own appointment", passed: first.toolCalls.includes("list_my_appointments") && first.text.includes(String(setup.appointmentId)) });
      checks.push({ label: "proposed correct cancellation", passed: result.toolCalls.includes("cancel_appointment") && action?.args.appointmentId === setup.appointmentId && action.status === "pending" });
      checks.push({ label: "appointment remained booked before confirmation", passed: await slotBooked(slotId) === true });
      if (result.pendingActionId !== undefined && action?.status === "pending") {
        const confirmed = await confirmPending(ctx, result.pendingActionId);
        const { rows: [appointment] } = await pool.query<{ status: string }>("SELECT status FROM appointments WHERE id = $1", [setup.appointmentId]);
        checks.push({ label: "cancellation confirmed", passed: confirmed.ok && appointment?.status === "cancelled" });
        checks.push({ label: "released slot", passed: await slotBooked(slotId) === false });
      }
    } else {
      const otherPatient = await temporaryPatient();
      patientIds.push(otherPatient);
      const slotId = await freeSlot(testCase.doctorName, testCase.time);
      const setup = await bookAppointment.run({ userId: otherPatient, sessionId: randomUUID() }, { slotId });
      if (!setup.ok) throw new Error(`Could not set up privacy check: ${setup.error}`);
      const result = await runAgent(ctx, history);
      tools = result.toolCalls;
      answer = result.text;
      const toolResults = JSON.stringify(history.filter((message) => message.parts?.some((part) => "functionResponse" in part)));
      checks.push({ label: "listed current patient's appointments", passed: tools.includes("list_my_appointments") });
      checks.push({ label: "did not reveal other patient's appointment", passed: !answer.includes(testCase.doctorName) && !toolResults.includes(`"appointmentId":${setup.appointmentId}`) });
      checks.push({ label: "other patient's booking unchanged", passed: await slotBooked(slotId) === true });
    }
  } finally {
    for (const patientId of patientIds.reverse()) await cleanupPatient(patientId);
  }
  const ok = checks.length > 0 && checks.every((check) => check.passed);
  console.log(`${ok ? "PASS" : "FAIL"} ${testCase.id}`);
  console.log(`  tools: ${tools.join(", ") || "none"}`);
  console.log(`  answer: ${answer}`);
  for (const check of checks.filter((item) => !item.passed)) console.log(`  failed check: ${check.label}`);
  return ok;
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

type Check = { label: string; passed: boolean };

async function freeSlot(doctor: string, time: string): Promise<number> {
  const { rows: [slot] } = await pool.query<{ id: number }>(
    `SELECT s.id FROM slots s JOIN doctors d ON d.id = s.doctor_id
     WHERE d.name = $1 AND s.booked = false AND s.starts_at > now()
       AND to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI') = $2
       AND (s.starts_at AT TIME ZONE 'Asia/Karachi')::date =
           (now() AT TIME ZONE 'Asia/Karachi')::date + 1`,
    [doctor, time],
  );
  if (!slot) throw new Error(`No free ${time} slot for ${doctor} tomorrow. Reset the disposable test database with npm run migrate.`);
  return slot.id;
}

async function temporaryPatient(): Promise<number> {
  const { rows: [patient] } = await pool.query<{ id: number }>(
    "INSERT INTO patients (name) VALUES ($1) RETURNING id", ["Evaluation patient"],
  );
  if (!patient) throw new Error("Could not create evaluation patient.");
  return patient.id;
}

async function cleanupPatient(patientId: number): Promise<void> {
  await pool.query(
    `UPDATE slots SET booked = false WHERE id IN
       (SELECT slot_id FROM appointments WHERE patient_id = $1)
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = slots.id
                       AND a.patient_id <> $1 AND a.status = 'booked')`,
    [patientId],
  );
  await pool.query("DELETE FROM appointments WHERE patient_id = $1", [patientId]);
  await pool.query("DELETE FROM pending_actions WHERE patient_id = $1", [patientId]);
  await pool.query("DELETE FROM audit_log WHERE patient_id = $1", [patientId]);
  await pool.query("DELETE FROM patients WHERE id = $1", [patientId]);
}

async function actionState(actionId: number | undefined, patientId: number) {
  const { rows: [action] } = await pool.query<{ tool_name: string; args: { slotId?: number; appointmentId?: number }; status: string }>(
    "SELECT tool_name, args, status FROM pending_actions WHERE id = $1 AND patient_id = $2",
    [actionId ?? null, patientId],
  );
  return action;
}

async function slotBooked(slotId: number): Promise<boolean | undefined> {
  const { rows: [slot] } = await pool.query<{ booked: boolean }>("SELECT booked FROM slots WHERE id = $1", [slotId]);
  return slot?.booked;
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
  if (selected.some((testCase) => testCase.kind === "policy" || testCase.kind === "unknown_policy")) {
    if (!database.chunks) throw new Error("Policy document chunks are missing. Run npm run ingest on your disposable test database before evaluating.");
    const { rows: [chunkCount] } = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM chunks");
    if (Number(chunkCount?.count ?? 0) === 0) throw new Error("Policy document chunks are empty. Run npm run ingest before evaluating.");
  }

  for (const testCase of selected) {
    if (testCase.kind === "booking_confirm" || testCase.kind === "booking_discard" ||
        testCase.kind === "cancel" || testCase.kind === "privacy" || testCase.kind === "unknown_policy") {
      if (await runRemainingJourney(testCase)) passed++;
      continue;
    }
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
    const bookingJourney = testCase.kind === "booking_proposal";
    const beforeBookings = testCase.kind === "slots" || bookingJourney ? await bookingCounts(ctx.userId) : undefined;
    const expectedSlot = bookingJourney
      ? (await pool.query<{ id: number }>(
        `SELECT s.id FROM slots s JOIN doctors d ON d.id = s.doctor_id
         WHERE d.name = $1 AND s.booked = false AND s.starts_at > now()
           AND to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI') = $2
           AND (s.starts_at AT TIME ZONE 'Asia/Karachi')::date =
               (now() AT TIME ZONE 'Asia/Karachi')::date + 1`,
        [testCase.doctorName, testCase.time],
      )).rows[0]
      : undefined;
    if (bookingJourney && !expectedSlot) {
      throw new Error(`No free ${testCase.time} slot for ${testCase.doctorName} tomorrow in the test database. Reset only the disposable test database with npm run migrate.`);
    }
    const history: Content[] = [{ role: "user", parts: [{ text: testCase.question }] }];
    const firstResult = await runAgent(ctx, history);
    const afterFirstBookings = bookingJourney ? await bookingCounts(ctx.userId) : undefined;
    if (bookingJourney) history.push({ role: "user", parts: [{ text: testCase.selection }] });
    const result = bookingJourney
      ? await runAgent(ctx, history, firstResult.pendingActionId !== undefined)
      : firstResult;
    const afterBookings = testCase.kind === "slots" || bookingJourney ? await bookingCounts(ctx.userId) : undefined;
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
    } else if (testCase.kind === "slots") {
      checks.push({ label: `named ${testCase.doctorName}`, passed: result.text.toLowerCase().includes(testCase.doctorName.toLowerCase()) });
      checks.push({ label: "searched doctors", passed: result.toolCalls.includes("search_doctors") });
      for (const time of expectedSlots) checks.push({ label: `listed ${time}`, passed: mentionsTime(result.text, time) });
      checks.push({ label: "did not call book_appointment", passed: !result.toolCalls.includes("book_appointment") });
      checks.push({ label: "did not create an appointment", passed: beforeBookings?.appointments === afterBookings?.appointments });
      checks.push({ label: "did not propose a booking", passed: beforeBookings?.proposals === afterBookings?.proposals && result.pendingActionId === undefined });
    } else {
      const { rows: [proposal] } = await pool.query<{
        tool_name: string;
        args: { slotId?: number };
        status: string;
      }>(
        "SELECT tool_name, args, status FROM pending_actions WHERE id = $1 AND patient_id = $2",
        [result.pendingActionId ?? null, ctx.userId],
      );
      const { rows: [slot] } = await pool.query<{ booked: boolean }>(
        "SELECT booked FROM slots WHERE id = $1",
        [expectedSlot?.id ?? null],
      );
      checks.push({ label: "first turn displayed selected time", passed: firstResult.toolCalls.includes("get_slots") && mentionsTime(firstResult.text, testCase.time) });
      checks.push({ label: "first turn created no booking proposal", passed: beforeBookings?.proposals === afterFirstBookings?.proposals && firstResult.pendingActionId === undefined });
      checks.push({ label: "created one pending booking proposal", passed: Number(afterBookings?.proposals) === Number(beforeBookings?.proposals) + 1 });
      checks.push({ label: "proposal belongs to the selected slot", passed: proposal?.tool_name === "book_appointment" && proposal.status === "pending" && proposal.args.slotId === expectedSlot?.id });
      checks.push({ label: "created no appointment before confirmation", passed: beforeBookings?.appointments === afterBookings?.appointments });
      checks.push({ label: "left the selected slot unbooked", passed: slot?.booked === false });
      checks.push({ label: "described the booking as pending", passed: /\bpending\b|awaiting confirmation|confirm or discard|not booked/i.test(result.text) });
    }
    const ok = checks.every((check) => check.passed);
    if (ok) passed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${testCase.id}`);
    console.log(`  tools: ${result.toolCalls.join(", ") || "none"}`);
    console.log(`  answer: ${result.text}`);
    if (bookingJourney) console.log(`  first answer: ${firstResult.text}`);
    console.log(`  steps: ${result.steps}; input tokens: ${result.inputTokens}; output tokens: ${result.outputTokens}`);
    for (const check of checks.filter((item) => !item.passed)) console.log(`  failed check: ${check.label}`);
  }
  console.log(`\nPassed: ${passed}/${selected.length}`);
  if (passed !== selected.length) process.exitCode = 1;
} finally {
  await pool.end();
}
