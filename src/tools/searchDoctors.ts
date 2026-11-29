import { z } from "zod";
import { query } from "../db.js";
import type { Tool } from "./types.js";

const Args = z.object({ specialty: z.string().min(2).describe("e.g. dermatology, general") });

export const searchDoctors: Tool = {
  name: "search_doctors",
  description: "Find doctors by specialty. Returns id, name and specialty. Use before checking slots.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: {
      specialty: { type: "STRING", description: "e.g. dermatology, general" },
    },
    required: ["specialty"],
  },
  risk: "read",
  run: async (_ctx, args: z.infer<typeof Args>) =>
    query("SELECT id, name, specialty FROM doctors WHERE specialty ILIKE $1", [`%${args.specialty}%`]),
};
