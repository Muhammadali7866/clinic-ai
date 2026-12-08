import readline from "node:readline/promises";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";
import { confirmPending, discardPending, getPendingBooking } from "./tools/confirmPending.js";

const ctx = { userId: 1 }; // the seeded Test Patient; a real server takes this from the session
const history: any[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let pendingActionId: number | undefined;

while (true) {
  const line = await rl.question("\nyou> ");
  if (line === "exit") break;
  const command = line.trim().toLowerCase();

  if (command === "confirm") {
    if (pendingActionId === undefined) {
      console.log("There’s no booking waiting for confirmation.");
    } else {
      try {
        const result = await confirmPending(ctx, pendingActionId);
        pendingActionId = undefined;
        const message = result.ok ? `Your appointment is booked. Appointment #${result.appointmentId}.` : result.error;
        console.log(message);
        history.push({ role: "user", parts: [{ text: `[app] Booking confirmation result: ${message}` }] });
      } catch (error) {
        console.error("Booking confirmation failed", error);
        console.log("Could not confirm the booking. You can try confirm again.");
      }
    }
    continue;
  }

  if (command === "discard") {
    if (pendingActionId === undefined) {
      console.log("There’s no booking request to discard.");
      continue;
    }

    try {
      const discarded = await discardPending(ctx, pendingActionId);
      pendingActionId = undefined;
      const message = discarded ? "Booking request discarded." : "That booking request is no longer pending.";
      console.log(message);
      history.push({ role: "user", parts: [{ text: `[app] Booking discard result: ${message}` }] });
    } catch (error) {
      console.error("Could not discard the booking request", error);
      console.log("Could not discard the booking request. Try typing discard again.");
    }
    continue;
  }

  history.push({ role: "user", parts: [{ text: line }] });
  const r = await runAgent(ctx, history);
  console.log("\n" + r.text);
  if (r.pendingActionId !== undefined) {
    const booking = await getPendingBooking(ctx, r.pendingActionId);
    if (booking) {
      pendingActionId = r.pendingActionId;
      console.log(`[app] Book ${booking.doctor} at ${booking.time} (Karachi time)? Type confirm or discard.`);
    } else {
      pendingActionId = undefined;
      console.log("[app] That booking request is unavailable.");
    }
  }
  console.log(
    `[steps ${r.steps} | tools ${r.toolCalls.join(", ") || "none"} | in ${r.inputTokens} out ${r.outputTokens}]`,
  );
}

rl.close();
await pool.end();
