import type { PoolClient } from "pg";
import { pool } from "./db.js";
import type { Ctx } from "./tools/types.js";

type AuditEvent = {
  tool: string;
  event: string;
  actionId?: number;
  details?: object;
};

export async function audit(ctx: Ctx, entry: AuditEvent, client: Pick<PoolClient, "query"> = pool): Promise<void> {
  await client.query(
    `INSERT INTO audit_log (patient_id, session_id, action_id, tool_name, event, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [ctx.userId, ctx.sessionId ?? null, entry.actionId ?? null, entry.tool, entry.event, JSON.stringify(entry.details ?? {})],
  );
}
