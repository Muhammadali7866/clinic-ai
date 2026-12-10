import { randomUUID } from "node:crypto";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";
import type { Content } from "@google/genai";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";
import { createSession, loadSessionHistory, saveMessage, saveMessages } from "./memory/history.js";
import { confirmPending, discardPending, getPendingActionDescription } from "./tools/confirmPending.js";
import type { ActionResult } from "./tools/types.js";

const { values: { resume } } = parseArgs({ options: { resume: { type: "string" } } });
if (resume !== undefined && !z.uuid().safeParse(resume).success) {
  console.error("Provide a valid session ID after --resume.");
  process.exit(1);
}

const ctx = { userId: 1, sessionId: resume ?? randomUUID() }; // Local demo patient.
let history: Content[] = [];
try {
  if (resume === undefined) {
    await createSession(ctx.userId, ctx.sessionId);
  } else {
    history = await loadSessionHistory(ctx.userId, ctx.sessionId);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Could not open the session.");
  await pool.end();
  process.exit(1);
}
console.log(`Session ID: ${ctx.sessionId}`);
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
  const beforeAgent = history.length;
  const r = await runAgent(ctx, history, pendingActionId !== undefined);
  await saveMessages(ctx.sessionId, history.slice(beforeAgent));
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
