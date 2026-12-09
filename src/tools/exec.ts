import { audit } from "../audit.js";
import { transaction } from "../db.js";
import { byName } from "./registry.js";
import type { Ctx } from "./types.js";

export async function execTool(
  ctx: Ctx,
  block: { id?: string; name: string; input?: unknown; args?: unknown; hasPendingAction?: boolean },
) {
  const tool = byName.get(block.name);
  function errorResult(message: string) {
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: message,
      response: { error: message },
      pendingActionId: undefined,
    };
  }

  try {
    if (!tool) {
      await audit(ctx, { tool: "unknown_tool", event: "rejected" });
      return errorResult(`Unknown tool ${block.name}`);
    }
    const rawArgs = block.input ?? block.args ?? {};
    const parsed = tool.schema.safeParse(rawArgs);
    if (!parsed.success) {
      await audit(ctx, { tool: tool.name, event: "invalid_arguments" });
      return errorResult("Invalid arguments: " + parsed.error.message);
    }

    let out: unknown;
    let pendingActionId: number | undefined;
    if (tool.risk === "write") {
      if (block.hasPendingAction) {
        await audit(ctx, { tool: tool.name, event: "proposal_blocked" });
        return errorResult("Ask the patient to confirm or discard the current proposal first.");
      }
      const description = await tool.describeAction(ctx, parsed.data);
      if (!description) {
        await audit(ctx, { tool: tool.name, event: "unavailable" });
        return errorResult("The requested item was not found or is no longer available.");
      }
      pendingActionId = await transaction(async (client) => {
        const { rows: [pending] } = await client.query<{ id: number }>(
          `INSERT INTO pending_actions (patient_id, tool_name, args)
           VALUES ($1, $2, $3) RETURNING id`,
          [ctx.userId, tool.name, JSON.stringify(parsed.data)],
        );
        if (!pending) throw new Error("Pending action was not saved");
        await audit(ctx, { tool: tool.name, event: "proposed", actionId: pending.id }, client);
        return pending.id;
      });
      out = {
        status: "pending_confirmation",
        actionId: pendingActionId,
        message: "The app is waiting for the patient to confirm or discard this request.",
      };
    } else {
      out = await tool.run(ctx, parsed.data);
      await audit(ctx, { tool: tool.name, event: "read" });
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
    try {
      await audit(ctx, { tool: tool?.name ?? "unknown_tool", event: "error" });
    } catch (auditError) {
      console.error("Could not record tool error", auditError);
    }
    return errorResult("The tool failed. Try again or hand off to a human.");
  }
}
