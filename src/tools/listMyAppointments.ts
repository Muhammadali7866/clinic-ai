import { z } from "zod";
import type { ReadTool } from "./types.js";

export const listMyAppointments = {
  name: "list_my_appointments",
  description: "List the current patient's bookings with appointment IDs, doctors, and times in Karachi time.",
  schema: z.object({}),
  parameters: null,
  risk: "read",
  run: async (ctx) => {
    const { query } = await import("../db.ts");
    return query(
      `SELECT a.id AS "appointmentId", d.name AS doctor,
              to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') AS time
       FROM appointments a
       JOIN slots s ON s.id = a.slot_id
       JOIN doctors d ON d.id = s.doctor_id
       WHERE a.patient_id = $1 AND a.status = 'booked'
       ORDER BY s.starts_at, a.id`,
      [ctx.userId],
    );
  },
} satisfies ReadTool;
