import { z } from "zod";
import { searchDoctors } from "./searchDoctors.ts";
import { getSlots } from "./getSlots.ts";
import { bookAppointment } from "./bookAppointment.ts";
import { searchPolicies } from "./searchPolicies.ts";
import { listMyAppointments } from "./listMyAppointments.ts";
import { cancelAppointment } from "./cancelAppointment.ts";
import { handoffToHuman } from "./handoffToHuman.ts";
import type { Tool } from "./types.js";

export const tools: Tool[] = [
  searchDoctors, getSlots, bookAppointment, searchPolicies, listMyAppointments,
  cancelAppointment, handoffToHuman,
];
export const byName = new Map(tools.map((t) => [t.name, t]));

export const toolDefs = tools.map((t) => ({
  name: t.name,
  description: t.description,
  ...(t.parameters === null ? {} : { parameters: t.parameters ?? z.toJSONSchema(t.schema) }),
}));

export const geminiTools = [
  {
    functionDeclarations: toolDefs,
  },
];
