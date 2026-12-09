import { z } from "zod";
import { query } from "../db.js";
import type { WriteTool } from "./types.js";

const Args = z.object({ appointmentId: z.number().int().positive().max(2_147_483_647) });

export const cancelAppointment: WriteTool = {
  name: "cancel_appointment",
  description: "Propose cancellation of an appointment the patient selected from list_my_appointments.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: { appointmentId: { type: "INTEGER" } },
    required: ["appointmentId"],
  },
  risk: "write",
  describeAction: async (ctx, args: z.infer<typeof Args>) => {
    const [appointment] = await query<{ doctor: string; time: string }>(
      `SELECT d.name AS doctor, to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') AS time
       FROM appointments a
       JOIN slots s ON s.id = a.slot_id
       JOIN doctors d ON d.id = s.doctor_id
       WHERE a.id = $1 AND a.patient_id = $2 AND a.status = 'booked'`,
      [args.appointmentId, ctx.userId],
    );
    if (appointment) {
      return `Cancel appointment #${args.appointmentId} with ${appointment.doctor} at ${appointment.time} (Karachi time)?`;
    }
  },
  execute: async (client, ctx, args: z.infer<typeof Args>) => {
    const { rows: [appointment] } = await client.query<{ slot_id: number }>(
      `UPDATE appointments SET status = 'cancelled'
       WHERE id = $1 AND patient_id = $2 AND status = 'booked'
       RETURNING slot_id`,
      [args.appointmentId, ctx.userId],
    );
    if (!appointment) return { ok: false, error: "Appointment not found." };

    await client.query("UPDATE slots SET booked = false WHERE id = $1", [appointment.slot_id]);
    return { ok: true, cancelledAppointmentId: args.appointmentId };
  },
};
