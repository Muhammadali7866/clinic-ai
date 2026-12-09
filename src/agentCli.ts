import { randomUUID } from "node:crypto";
import readline from "node:readline/promises";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";
import { createSession, saveMessage } from "./memory/history.js";
import { confirmPending, discardPending, getPendingActionDescription } from "./tools/confirmPending.js";
import type { ActionResult } from "./tools/types.js";

const ctx = { userId: 1, sessionId: randomUUID() }; // Local demo patient.
await createSession(ctx.userId, ctx.sessionId);
console.log(`Session ID: ${ctx.sessionId}`);
const history: any[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let pendingActionId: number | undefined;
function confirmationMessage(result: ActionResult): string {
  if (!result.ok) return result.error;
  if ("appointmentId" in result) return `Your appointment is booked. Appointment #${result.appointmentId}.`;
  if ("cancelledAppointmentId" in result) return `Appointment #${result.cancelledAppointmentId} was cancelled.`;
  return `Your request was recorded for clinic staff. Case #${result.caseId}.`;
}

while (true) {
  const line = await rl.question("\nyou> ");
  if (line === "exit") break;
  const command = line.trim().toLowerCase();

  if (command === "confirm") {
    if (pendingActionId === undefined) {
      console.log("There’s no request waiting for confirmation.");
    } else {
      try {
        const result = await confirmPending(ctx, pendingActionId);
        pendingActionId = undefined;
        const message = confirmationMessage(result);
        console.log(message);
        history.push({ role: "user", parts: [{ text: `[app] Confirmation result: ${message}` }] });
      } catch (error) {
        console.error("Confirmation failed", error);
        console.log("Could not confirm the request. Try typing confirm again.");
      }
    }
    continue;
  }

  if (command === "discard") {
    if (pendingActionId === undefined) {
      console.log("There’s no request to discard.");
      continue;
    }

    try {
      const discarded = await discardPending(ctx, pendingActionId);
      pendingActionId = undefined;
      const message = discarded ? "Request discarded." : "That request is no longer pending.";
      console.log(message);
      history.push({ role: "user", parts: [{ text: `[app] Discard result: ${message}` }] });
    } catch (error) {
      console.error("Could not discard the request", error);
      console.log("Could not discard the request. Try typing discard again.");
    }
    continue;
  }

  const userMessage = { role: "user", parts: [{ text: line }] };
  await saveMessage(ctx.sessionId, userMessage);
  history.push(userMessage);
  const r = await runAgent(ctx, history, pendingActionId !== undefined);
  if (r.text.trim()) {
    await saveMessage(ctx.sessionId, { role: "model", parts: [{ text: r.text }] });
  }
  console.log("\n" + r.text);
  if (r.pendingActionId !== undefined) {
    const description = await getPendingActionDescription(ctx, r.pendingActionId);
    if (description) {
      pendingActionId = r.pendingActionId;
      console.log(`[app] ${description} Type confirm or discard.`);
    } else {
      pendingActionId = undefined;
      console.log("[app] That request is unavailable.");
    }
  }
  console.log(
    `[steps ${r.steps} | tools ${r.toolCalls.join(", ") || "none"} | in ${r.inputTokens} out ${r.outputTokens}]`,
  );
}

rl.close();
await pool.end();
