import { z } from "zod";
import type { PoolClient } from "pg";
import type { Ctx, WriteTool } from "./types.js";

export const bookingArgs = z.object({
  slotId: z.number().int().positive().max(2_147_483_647).describe("slotId from get_slots"),
});

export type BookingResult = { ok: true; appointmentId: number } | { ok: false; error: string };

export async function bookSlot(client: PoolClient, ctx: Ctx, slotId: number): Promise<BookingResult> {
  const slot = await client.query(
    "UPDATE slots SET booked = true WHERE id = $1 AND booked = false AND starts_at > now() RETURNING id",
    [slotId],
  );
  if (slot.rowCount === 0) return { ok: false, error: "That slot is not available." };

  const { rows: [appointment] } = await client.query<{ id: number }>(
    "INSERT INTO appointments (patient_id, slot_id) VALUES ($1, $2) RETURNING id",
    [ctx.userId, slotId],
  );
  if (!appointment) throw new Error("Booking did not return an appointment ID");
  return { ok: true, appointmentId: appointment.id };
}

export const bookAppointment = {
  name: "book_appointment",
  description:
    "Book the given slot for the current patient. Only call after the user has chosen a specific slot.",
  schema: bookingArgs,
  parameters: {
    type: "OBJECT",
    properties: {
      slotId: { type: "INTEGER", description: "Numeric slotId obtained from get_slots" },
    },
    required: ["slotId"],
  },
  risk: "write",
  describeAction: async (_ctx, args: z.infer<typeof bookingArgs>) => {
    const { query } = await import("../db.ts");
    const [slot] = await query<{ doctor: string; time: string }>(
      `SELECT d.name AS doctor, to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') AS time
       FROM slots s JOIN doctors d ON d.id = s.doctor_id
       WHERE s.id = $1 AND s.booked = false AND s.starts_at > now()`,
      [args.slotId],
    );
    if (slot) return `Book ${slot.doctor} at ${slot.time} (Karachi time)?`;
  },
  execute: (client, ctx, args: z.infer<typeof bookingArgs>) => bookSlot(client, ctx, args.slotId),
  run: async (ctx, args: z.infer<typeof bookingArgs>) => {
    const { transaction } = await import("../db.ts");
    return transaction((client) => bookSlot(client, ctx, args.slotId));
  },
} satisfies WriteTool & { run: (ctx: Ctx, args: z.infer<typeof bookingArgs>) => Promise<BookingResult> };
