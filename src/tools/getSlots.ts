import { z } from "zod";

export const GetSlotsArgs = z.object({
  doctorId: z.number().int().describe("Numeric doctor id"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date as YYYY-MM-DD"),
});

export const getSlotsDef = {
  name: "get_slots",
  description:
    "List the free appointment times for one doctor on one date. Use when the user asks about availability.",
  parameters: {
    type: "OBJECT",
    properties: {
      doctorId: { type: "INTEGER", description: "Numeric doctor id" },
      date: { type: "STRING", description: "Date as YYYY-MM-DD" },
    },
    required: ["doctorId", "date"],
  },
};

// Fake data for now. Phase 4 replaces this with Postgres.
export async function getSlots(args: z.infer<typeof GetSlotsArgs>): Promise<string[]> {
  return args.doctorId === 1 ? ["10:00", "11:30"] : [];
}
