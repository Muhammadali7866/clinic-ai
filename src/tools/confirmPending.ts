import { audit } from "../audit.js";
import { query, transaction } from "../db.js";
import { byName } from "./registry.js";
import type { ActionResult, Ctx } from "./types.js";

export async function getPendingActionDescription(ctx: Ctx, actionId: number): Promise<string | undefined> {
  const [pending] = await query<{ tool_name: string; args: unknown }>(
    `SELECT tool_name, args FROM pending_actions
     WHERE id = $1 AND patient_id = $2 AND status = 'pending'`,
    [actionId, ctx.userId],
  );
  if (!pending) return;
  const tool = byName.get(pending.tool_name);
  if (tool?.risk !== "write") return;
  return tool.describeAction(ctx, tool.schema.parse(pending.args));
}

export async function confirmPending(ctx: Ctx, actionId: number): Promise<ActionResult> {
  return transaction(async (client) => {
    const { rows: [pending] } = await client.query<{ tool_name: string; args: unknown; expired: boolean }>(
      `WITH pending AS MATERIALIZED (
         SELECT tool_name, args, created_at FROM pending_actions
         WHERE id = $1 AND patient_id = $2 AND status = 'pending'
         FOR UPDATE
       )
       SELECT tool_name, args, created_at <= clock_timestamp() - interval '10 minutes' AS expired
       FROM pending`,
      [actionId, ctx.userId],
    );
    if (!pending) {
      await audit(ctx, { tool: "pending_action", event: "confirmation_denied", actionId }, client);
      return { ok: false, error: "There is no matching request waiting for confirmation." };
    }
    const toolName = pending.tool_name;
    if (pending.expired) {
      await client.query("UPDATE pending_actions SET status = 'expired' WHERE id = $1", [actionId]);
      await audit(ctx, { tool: toolName, event: "expired", actionId }, client);
      const error = toolName === "book_appointment"
        ? "This booking request expired. Please choose a slot again."
        : "This request expired. Please make a new request.";
      return { ok: false, error };
    }

    const tool = byName.get(toolName);
    if (tool?.risk !== "write") throw new Error("Pending write tool is unavailable");
    const result = await tool.execute(client, ctx, tool.schema.parse(pending.args));
    await client.query("UPDATE pending_actions SET status = $2 WHERE id = $1", [
      actionId, result.ok ? "completed" : "failed",
    ]);

    await audit(ctx, { tool: toolName, event: result.ok ? "completed" : "failed", actionId, details: result }, client);
    return result;
  });
}

export async function discardPending(ctx: Ctx, actionId: number): Promise<boolean> {
  return transaction(async (client) => {
    const { rows: [discarded] } = await client.query<{ tool_name: string }>(
      `UPDATE pending_actions SET status = 'discarded'
       WHERE id = $1 AND patient_id = $2 AND status = 'pending'
       RETURNING tool_name`,
      [actionId, ctx.userId],
    );
    await audit(ctx, {
      tool: discarded?.tool_name ?? "pending_action",
      event: discarded ? "discarded" : "discard_denied",
      actionId,
    }, client);
    return discarded !== undefined;
  });
}
