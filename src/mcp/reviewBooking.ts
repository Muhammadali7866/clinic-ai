import { createInterface } from "node:readline/promises";
import { clinicId, localPatientContext, mcpReviewSource, verifyLocalPatient } from "./patient.ts";

async function reviewBooking() {
  const action = clinicId.safeParse(Number(process.argv[2]));
  if (!action.success) throw new Error("Usage: npm run mcp:review -- <actionId>");
  const actionId = action.data;
  const ctx = localPatientContext();
  if (!ctx) throw new Error("Set MCP_DEMO_PATIENT_ID to the demo patient who requested this booking.");
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Review the booking in an interactive terminal.");
  }

  const { pool, query } = await import("../db.ts");
  try {
    const { confirmPending, discardPending, getPendingActionDescription } = await import("../tools/confirmPending.ts");
    await verifyLocalPatient(ctx);
    const [proposal] = await query(
      `SELECT id FROM pending_actions
       WHERE id = $1 AND patient_id = $2 AND tool_name = 'book_appointment' AND status = 'pending'
         AND EXISTS (
           SELECT 1 FROM audit_log
           WHERE action_id = $1 AND patient_id = $2 AND session_id = $3
             AND tool_name = 'book_appointment' AND event = 'proposed'
         )`,
      [actionId, ctx.userId, mcpReviewSource],
    );
    if (!proposal) throw new Error("There is no matching MCP booking request for this patient.");

    const description = await getPendingActionDescription(ctx, actionId);
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    let decision: string;
    try {
      console.log(description ?? "This slot is no longer available.");
      const prompt = description ? "Type confirm or discard (Enter leaves pending): " : "Type discard (Enter leaves pending): ";
      decision = (await terminal.question(prompt)).trim().toLowerCase();
    } finally {
      terminal.close();
    }

    if (decision === "confirm" && description) {
      const result = await confirmPending(ctx, actionId);
      if (!result.ok) throw new Error(result.error);
      if (!("appointmentId" in result)) throw new Error("The booking confirmation returned an unexpected result.");
      console.log(`Appointment #${result.appointmentId} booked.`);
    } else if (decision === "discard") {
      if (!await discardPending(ctx, actionId)) throw new Error("That request is no longer pending.");
      console.log("Booking request discarded.");
    } else {
      console.log("No decision recorded.");
    }
  } finally {
    await pool.end();
  }
}

try {
  await reviewBooking();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
