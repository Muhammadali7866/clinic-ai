import { z } from "zod";
import { searchDoctors } from "./searchDoctors.js";
import { getSlots } from "./getSlots.js";
import { bookAppointment } from "./bookAppointment.js";
import { searchPolicies } from "./searchPolicies.js";
import { listMyAppointments } from "./listMyAppointments.js";
import { cancelAppointment } from "./cancelAppointment.js";
import { handoffToHuman } from "./handoffToHuman.js";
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
