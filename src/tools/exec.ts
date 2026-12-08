import { query } from "../db.js";
import { byName } from "./registry.js";
import type { Ctx } from "./types.js";

export async function execTool(
  ctx: Ctx,
  block: { id?: string; name: string; input?: unknown; args?: unknown },
) {
  const tool = byName.get(block.name);
  if (!tool) {
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: `Unknown tool ${block.name}`,
      response: { error: `Unknown tool ${block.name}` },
    };
  }

  const rawArgs = block.input ?? block.args ?? {};
  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: "Invalid arguments: " + parsed.error.message,
      response: { error: "Invalid arguments: " + parsed.error.message },
    };
  }

  try {
    let out: unknown;
    let pendingActionId: number | undefined;
    if (tool.risk === "write") {
      const [pending] = await query<{ id: number }>(
        `INSERT INTO pending_actions (patient_id, tool_name, args)
         VALUES ($1, $2, $3) RETURNING id`,
        [ctx.userId, tool.name, JSON.stringify(parsed.data)],
      );
      if (!pending) throw new Error("Pending action was not saved");
      pendingActionId = pending.id;
      out = {
        status: "pending_confirmation",
        actionId: pending.id,
        message: "The request is pending. No appointment was booked.",
      };
    } else {
      out = await tool.run(ctx, parsed.data);
    }
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: false,
      content: JSON.stringify(out),
      response: { result: out },
      pendingActionId,
    };
  } catch (e) {
    console.error("tool failed", block.name, e);
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: "The tool failed. Try again or hand off to a human.",
      response: { error: "The tool failed. Try again or hand off to a human." },
    };
  }
}
