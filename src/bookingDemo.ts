import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bookingArgs } from "./tools/bookAppointment.js";
import { confirmPending, discardPending } from "./tools/confirmPending.js";
import { execTool } from "./tools/exec.js";

const demoPatient = { userId: 1 };
const doctorName = "Dr. Khan";
const dateFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Karachi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const page = readFileSync(new URL("../web/booking-demo.html", import.meta.url), "utf8");
const Decision = z.object({ token: z.uuid(), decision: z.enum(["confirm", "discard"]) });

export function registerBookingDemo(app: FastifyInstance) {
  const proposals = new Map<string, { actionId: number; expiresAt: number }>();

  app.get("/", (_, reply) => reply.type("text/html; charset=utf-8").send(page));

  app.get("/demo/slots", async (_, reply) => {
    const date = dateFormat.format(Date.now() + 24 * 60 * 60 * 1000);
    const doctors = await execTool(demoPatient, { name: "search_doctors", args: { name: doctorName } });
    if (!("result" in doctors.response)) return reply.code(503).send({ message: doctors.response.error });
    const doctor = z.array(z.object({ id: z.number(), name: z.string() }))
      .parse(doctors.response.result).find(({ name }) => name === doctorName);
    if (!doctor) return reply.code(404).send({ message: "Dr. Khan is missing from the demo database." });

    const slots = await execTool(demoPatient, { name: "get_slots", args: { doctorId: doctor.id, date } });
    if (!("result" in slots.response)) return reply.code(503).send({ message: slots.response.error });
    return { date, slots: slots.response.result };
  });

  app.post("/demo/propose", async (request, reply) => {
    const args = bookingArgs.safeParse(request.body);
    if (!args.success) return reply.code(400).send({ message: "Choose a valid slot." });

    const proposal = await execTool(demoPatient, { name: "book_appointment", args: args.data });
    if (proposal.pendingActionId === undefined) {
      return reply.code(409).send({ message: "That slot could not be proposed. Refresh the available times and try again." });
    }

    for (const [token, pending] of proposals) {
      if (pending.expiresAt <= Date.now()) proposals.delete(token);
    }
    const token = randomUUID();
    proposals.set(token, { actionId: proposal.pendingActionId, expiresAt: Date.now() + 10 * 60 * 1000 });
    return { token };
  });

  app.post("/demo/decide", async (request, reply) => {
    const input = Decision.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ message: "Choose confirm or discard." });

    const { token, decision } = input.data;
    const proposal = proposals.get(token);
    if (!proposal) return { status: "unavailable", message: "That request is no longer pending. Choose a slot again." };

    if (decision === "confirm") {
      const result = await confirmPending(demoPatient, proposal.actionId);
      proposals.delete(token);
      if (!result.ok) return { status: "unavailable", message: result.error };
      if (!("appointmentId" in result)) throw new Error("Expected a booking confirmation.");
      return { status: "booked", appointmentId: result.appointmentId };
    }

    const discarded = await discardPending(demoPatient, proposal.actionId);
    proposals.delete(token);
    return discarded
      ? { status: "discarded" }
      : { status: "unavailable", message: "That request is no longer pending. Choose a slot again." };
  });
}
