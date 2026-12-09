import { z } from "zod";
import type { WriteTool } from "./types.js";

const Args = z.object({ summary: z.string().trim().min(1).max(500) });

export const handoffToHuman: WriteTool = {
  name: "handoff_to_human",
  description: "Propose a staff follow-up when the patient asks for help. Include a short summary relevant to the request.",
  schema: Args,
  parameters: {
    type: "OBJECT",
    properties: { summary: { type: "STRING" } },
    required: ["summary"],
  },
  risk: "write",
  describeAction: async (_ctx, args: z.infer<typeof Args>) =>
    `Share this request with clinic staff? ${JSON.stringify(args.summary)}`,
  execute: async (client, ctx, args: z.infer<typeof Args>) => {
    const { rows: [handoff] } = await client.query<{ id: number }>(
      "INSERT INTO handoff_cases (patient_id, summary) VALUES ($1, $2) RETURNING id",
      [ctx.userId, args.summary],
    );
    if (!handoff) throw new Error("Handoff did not return a case ID");
    return { ok: true, caseId: handoff.id };
  },
};
