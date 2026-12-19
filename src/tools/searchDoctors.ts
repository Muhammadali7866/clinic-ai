import { z } from "zod";
import { query } from "../db.js";
import type { Tool } from "./types.js";

const Args = z.object({
  specialty: z.string().min(2).optional().describe("e.g. dermatology, general"),
  name: z.string().min(2).optional().describe("e.g. Dr. Khan"),
}).refine(({ specialty, name }) => specialty !== undefined || name !== undefined);

export const searchDoctors: Tool = {
  name: "search_doctors",
  description: "Find doctors by name or specialty. Use name when the patient names a doctor. Returns id, name and specialty. Use before checking slots.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: {
      specialty: { type: "STRING", description: "e.g. dermatology, general" },
      name: { type: "STRING", description: "Doctor name, e.g. Dr. Khan" },
    },
  },
  risk: "read",
  run: async (_ctx, args: z.infer<typeof Args>) => {
    const term = args.name ?? args.specialty!;
    return query(
      `SELECT id, name, specialty FROM doctors
       WHERE specialty ILIKE $1
          OR regexp_replace(lower(name), '[^a-z0-9]+', '', 'g')
             LIKE '%' || regexp_replace(lower($2::text), '[^a-z0-9]+', '', 'g') || '%'`,
      [`%${term}%`, term],
    );
  },
};
