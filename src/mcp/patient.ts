import { z } from "zod";
import type { Ctx } from "../tools/types.js";

export const clinicId = z.number().int().positive().max(2_147_483_647);
export const mcpReviewSource = "mcp-local";

export function localPatientContext(): Ctx | undefined {
  const configuredId = process.env.MCP_DEMO_PATIENT_ID;
  if (configuredId === undefined) return;
  const parsed = clinicId.safeParse(Number(configuredId));
  if (!parsed.success) throw new Error("MCP_DEMO_PATIENT_ID must be a positive patient ID.");
  return { userId: parsed.data, sessionId: mcpReviewSource };
}

export async function verifyLocalPatient(ctx: Ctx): Promise<void> {
  const { query } = await import("../db.ts");
  const [patient] = await query("SELECT id FROM patients WHERE id = $1", [ctx.userId]);
  if (!patient) throw new Error("The configured demo patient does not exist.");
}
