import { z } from "zod";
import type { ReadTool } from "./types.js";

const Args = z.object({
  doctorId: z.number().int().positive().max(2_147_483_647),
  date: z.iso.date().describe("Date in Karachi time, formatted as YYYY-MM-DD"),
});

export async function findSlots(args: z.infer<typeof Args>) {
  const { query } = await import("../db.ts");
  return query<{ slotId: number; time: string }>(
    `SELECT id AS "slotId", to_char(starts_at AT TIME ZONE 'Asia/Karachi', 'HH24:MI') AS time
     FROM slots
     WHERE doctor_id = $1 AND booked = false AND starts_at > now()
       AND (starts_at AT TIME ZONE 'Asia/Karachi')::date = $2::date
     ORDER BY starts_at`,
    [args.doctorId, args.date],
  );
}

export const getSlots = {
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
  run: (_ctx, args: z.infer<typeof Args>) => findSlots(args),
} satisfies ReadTool;
