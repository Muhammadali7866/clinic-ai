import { z } from "zod";
import { searchDoctors } from "./searchDoctors.js";
import { getSlots } from "./getSlots.js";
import { bookAppointment } from "./bookAppointment.js";
import { searchPolicies } from "./searchPolicies.js";
import type { Tool } from "./types.js";

export const tools: Tool[] = [searchDoctors, getSlots, bookAppointment, searchPolicies];
export const byName = new Map(tools.map((t) => [t.name, t]));

export const toolDefs = tools.map((t) => ({
  name: t.name,
  description: t.description,
  parameters: t.parameters ?? (z.toJSONSchema(t.schema) as any),
}));

export const geminiTools = [
  {
    functionDeclarations: toolDefs,
  },
];
