import { z } from "zod";
import { query } from "../db.js";
import type { Tool } from "./types.js";

const Args = z.object({
  doctorId: z.number().int(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD"),
});

export const getSlots: Tool = {
  name: "get_slots",
  description:
    "List free slots (slotId and local time) for one doctor on one date. Needs a doctorId from search_doctors.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: {
      doctorId: { type: "INTEGER", description: "Numeric doctor id" },
      date: { type: "STRING", description: "Date formatted as YYYY-MM-DD" },
    },
    required: ["doctorId", "date"],
  },
  risk: "read",
  run: async (_ctx, args: z.infer<typeof Args>) =>
    query(
      `SELECT id AS "slotId", to_char(starts_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI') AS time
       FROM slots
       WHERE doctor_id = $1 AND booked = false AND starts_at > now()
         AND (starts_at AT TIME ZONE 'Asia/Karachi')::date = $2::date
       ORDER BY starts_at`,
      [args.doctorId, args.date],
    ),
};
