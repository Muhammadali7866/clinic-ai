import { randomUUID } from "node:crypto";
import readline from "node:readline/promises";
import { parseArgs } from "node:util";
import type { Content } from "@google/genai";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";
import { createSession, loadSessionContext, saveMessage, saveMessages } from "./memory/history.js";
import { FORGET_MARKER, forgetPreferences, listPreferences, recallPreferences, rememberPreferences } from "./memory/preferences.js";
import { needsSummary, summarizeSession } from "./memory/summary.js";
import { confirmPending, discardPending, getPendingActionDescription } from "./tools/confirmPending.js";
import type { ActionResult } from "./tools/types.js";

const { values: { resume } } = parseArgs({ options: { resume: { type: "string" } } });
if (resume !== undefined && !z.uuid().safeParse(resume).success) {
  console.error("Provide a valid session ID after --resume.");
  process.exit(1);
}

const ctx = { userId: 1, sessionId: resume ?? randomUUID() }; // Local demo patient.
let history: Content[] = [];
let summary: string | null = null;
try {
  if (resume === undefined) {
    await createSession(ctx.userId, ctx.sessionId);
  } else {
    const saved = await loadSessionContext(ctx.userId, ctx.sessionId);
    history = saved.messages.map(({ content }) => content);
    summary = saved.summary;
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
  if (line.trim().toLowerCase() === "exit") {
    try {
      const saved = await rememberPreferences(ctx.userId, ctx.sessionId);
      if (saved > 0) console.log(`[memory] Saved ${saved} patient preference(s).`);
    } catch (error) {
      console.error("Could not save preferences from this session.", error);
    }
    break;
  }
  const command = line.trim().toLowerCase();

  if (command === "/memories") {
    const saved = await listPreferences(ctx.userId);
    console.log(saved.length === 0
      ? "No saved preferences."
      : saved.map(({ category, value }) => `${category}: ${value}`).join("\n"));
    continue;
  }

  if (command === "/forget" || command.startsWith("/forget ")) {
    const requested = command.slice("/forget".length).trim();
    const category = requested === "" ? undefined
      : z.enum(["appointment_time", "doctor", "communication"]).safeParse(requested).data;
    if (requested !== "" && category === undefined) {
      console.log("Use /forget for all preferences, or /forget appointment_time, doctor, or communication.");
      continue;
    }
    const removed = await forgetPreferences(ctx.userId, category);
    const marker: Content = { role: "user", parts: [{ text: FORGET_MARKER }] };
    await saveMessage(ctx.sessionId, marker);
    history.push(marker);
    console.log(`Forgot ${removed} saved preference(s).`);
    continue;
  }

  if (command === "confirm") {
    if (pendingActionId === undefined) {
      console.log("There’s no request waiting for confirmation.");
    } else {
      try {
        const result = await confirmPending(ctx, pendingActionId);
        pendingActionId = undefined;
        const message = confirmationMessage(result);
        console.log(message);
        const outcome: Content = { role: "user", parts: [{ text: `[app] Confirmation result: ${message}` }] };
        await saveMessage(ctx.sessionId, outcome);
        history.push(outcome);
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
      const outcome: Content = { role: "user", parts: [{ text: `[app] Discard result: ${message}` }] };
      await saveMessage(ctx.sessionId, outcome);
      history.push(outcome);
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
  let preferences: string[] = [];
  try {
    preferences = await recallPreferences(ctx.userId, line);
  } catch (error) {
    console.error("Could not recall preferences; continuing without them.", error);
  }
  const r = await runAgent(ctx, history, pendingActionId !== undefined, summary, preferences);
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
    `[steps ${r.steps} | tools ${r.toolCalls.join(", ") || "none"} | policy search ${r.policySearchUsed ? "yes" : "no"} | in ${r.inputTokens} out ${r.outputTokens}]`,
  );
  if (needsSummary(history, summary)) {
    try {
      if (await summarizeSession(ctx.userId, ctx.sessionId)) {
        const saved = await loadSessionContext(ctx.userId, ctx.sessionId);
        history = saved.messages.map(({ content }) => content);
        summary = saved.summary;
        console.log("[memory] Older conversation summarized.");
      }
    } catch (error) {
      console.error("Could not summarize older messages; full history is still available.", error);
    }
  }
}

rl.close();
await pool.end();
