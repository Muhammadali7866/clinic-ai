import { z } from "zod";
import { pool } from "../db.js";
import type { Tool } from "./types.js";

const Args = z.object({ slotId: z.number().int().describe("slotId from get_slots") });

export const bookAppointment: Tool = {
  name: "book_appointment",
  description:
    "Book the given slot for the current patient. Only call after the user has chosen a specific slot.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: {
      slotId: { type: "INTEGER", description: "Numeric slotId obtained from get_slots" },
    },
    required: ["slotId"],
  },
  risk: "write",
  run: async (ctx, args: z.infer<typeof Args>) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const slot = await client.query(
        "UPDATE slots SET booked = true WHERE id = $1 AND booked = false AND starts_at > now() RETURNING id",
        [args.slotId],
      );
      if (slot.rowCount === 0) {
        await client.query("ROLLBACK");
        return { ok: false, error: "That slot is not available." };
      }
      const appt = await client.query(
        "INSERT INTO appointments (patient_id, slot_id) VALUES ($1, $2) RETURNING id",
        [ctx.userId, args.slotId],
      );
      await client.query("COMMIT");
      return { ok: true, appointmentId: appt.rows[0].id };
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  },
};
