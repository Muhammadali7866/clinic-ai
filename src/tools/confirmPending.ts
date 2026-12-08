import { query, transaction } from "../db.js";
import { bookingArgs, bookAppointment, bookSlot } from "./bookAppointment.js";
import type { BookingResult } from "./bookAppointment.js";
import type { Ctx } from "./types.js";

export async function getPendingBooking(ctx: Ctx, actionId: number) {
  const [booking] = await query<{ doctor: string; time: string }>(
    `SELECT d.name AS doctor,
            to_char(s.starts_at AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') AS time
     FROM pending_actions p
     JOIN slots s ON to_jsonb(s.id) = p.args->'slotId'
     JOIN doctors d ON d.id = s.doctor_id
     WHERE p.id = $1 AND p.patient_id = $2 AND p.tool_name = $3 AND p.status = 'pending'`,
    [actionId, ctx.userId, bookAppointment.name],
  );
  return booking;
}

export async function confirmPending(ctx: Ctx, actionId: number): Promise<BookingResult> {
  return transaction(async (client) => {
    const { rows: [pending] } = await client.query<{ args: unknown; expired: boolean }>(
      `WITH pending AS MATERIALIZED (
         SELECT args, created_at FROM pending_actions
         WHERE id = $1 AND patient_id = $2 AND tool_name = $3 AND status = 'pending'
         FOR UPDATE
       )
       SELECT args, created_at <= clock_timestamp() - interval '10 minutes' AS expired
       FROM pending`,
      [actionId, ctx.userId, bookAppointment.name],
    );
    if (!pending) return { ok: false, error: "There is no matching booking waiting for confirmation." };
    if (pending.expired) {
      await client.query("UPDATE pending_actions SET status = 'expired' WHERE id = $1", [actionId]);
      return { ok: false, error: "This booking request expired. Please choose a slot again." };
    }

    const args = bookingArgs.parse(pending.args);
    const result = await bookSlot(client, ctx, args.slotId);
    if (!result.ok) return result;

    await client.query("UPDATE pending_actions SET status = 'completed' WHERE id = $1", [actionId]);
    return result;
  });
}

export async function discardPending(ctx: Ctx, actionId: number): Promise<boolean> {
  const [discarded] = await query<{ id: number }>(
    `UPDATE pending_actions
     SET status = 'discarded'
     WHERE id = $1 AND patient_id = $2 AND status = 'pending'
     RETURNING id`,
    [actionId, ctx.userId],
  );
  return discarded !== undefined;
}
