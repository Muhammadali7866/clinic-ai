import { describe, it, expect, beforeEach } from "vitest";
import { query } from "../src/db.js";
import { searchDoctors } from "../src/tools/searchDoctors.js";
import { bookAppointment } from "../src/tools/bookAppointment.js";
import { execTool } from "../src/tools/exec.js";
import { confirmPending, discardPending, getPendingBooking } from "../src/tools/confirmPending.js";

const ctx = { userId: 1 };

beforeEach(async () => {
  await query("DELETE FROM appointments");
  await query("UPDATE slots SET booked = false");
});

describe("tools", () => {
  it("finds dermatologists", async () => {
    const rows = (await searchDoctors.run(ctx, { specialty: "dermatology" })) as any[];
    expect(rows.length).toBe(2);
  });

  it("does not double book a slot", async () => {
    const [{ id }] = await query("SELECT id FROM slots WHERE starts_at > now() ORDER BY id LIMIT 1");
    const first: any = await bookAppointment.run(ctx, { slotId: id });
    const second: any = await bookAppointment.run(ctx, { slotId: id });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
  });

  it("saves a booking proposal without reserving the slot", async () => {
    const [slot] = await query<{ id: number }>(
      "SELECT id FROM slots WHERE starts_at > now() AND booked = false ORDER BY id LIMIT 1",
    );
    if (!slot) throw new Error("Missing future test slot");

    const reply = await execTool(ctx, { name: "book_appointment", args: { slotId: slot.id } });
    expect(reply.response).toMatchObject({
      result: { status: "pending_confirmation", actionId: expect.any(Number) },
    });
    const result = JSON.parse(reply.content) as { actionId: number };

    expect(await query("SELECT patient_id, tool_name, args, status FROM pending_actions WHERE id = $1", [result.actionId]))
      .toEqual([{ patient_id: ctx.userId, tool_name: "book_appointment", args: { slotId: slot.id }, status: "pending" }]);
    expect(await query("SELECT booked FROM slots WHERE id = $1", [slot.id])).toEqual([{ booked: false }]);
    expect(await query("SELECT id FROM appointments WHERE slot_id = $1", [slot.id])).toEqual([]);
  });

  it("confirms the patient's pending booking exactly once", async () => {
    const [slot] = await query<{ id: number }>(
      "SELECT id FROM slots WHERE starts_at > now() AND booked = false ORDER BY id LIMIT 1",
    );
    if (!slot) throw new Error("Missing future test slot");

    const proposal = await execTool(ctx, { name: "book_appointment", args: { slotId: slot.id } });
    const { pendingActionId } = proposal;
    if (pendingActionId === undefined) throw new Error("Missing pending request");

    expect(await getPendingBooking(ctx, pendingActionId)).toMatchObject({
      doctor: expect.any(String),
      time: expect.any(String),
    });
    expect(await getPendingBooking({ userId: 2 }, pendingActionId)).toBeUndefined();
    expect(await confirmPending({ userId: 2 }, pendingActionId)).toMatchObject({ ok: false });
    expect(await query("SELECT id FROM appointments WHERE slot_id = $1", [slot.id])).toEqual([]);

    const results = await Promise.all([
      confirmPending(ctx, pendingActionId),
      confirmPending(ctx, pendingActionId),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await query("SELECT patient_id FROM appointments WHERE slot_id = $1", [slot.id]))
      .toEqual([{ patient_id: ctx.userId }]);
    expect(await query("SELECT booked FROM slots WHERE id = $1", [slot.id])).toEqual([{ booked: true }]);
    expect(await query("SELECT status FROM pending_actions WHERE id = $1", [pendingActionId]))
      .toEqual([{ status: "completed" }]);
  });

  it("discards the patient's pending booking and prevents confirmation", async () => {
    const [slot] = await query<{ id: number }>(
      "SELECT id FROM slots WHERE starts_at > now() AND booked = false ORDER BY id LIMIT 1",
    );
    if (!slot) throw new Error("Missing future test slot");

    const proposal = await execTool(ctx, { name: "book_appointment", args: { slotId: slot.id } });
    const { pendingActionId } = proposal;
    if (pendingActionId === undefined) throw new Error("Missing pending request");

    expect(await discardPending({ userId: 2 }, pendingActionId)).toBe(false);
    expect(await discardPending(ctx, pendingActionId)).toBe(true);
    expect(await discardPending(ctx, pendingActionId)).toBe(false);
    expect(await confirmPending(ctx, pendingActionId)).toMatchObject({ ok: false });

    expect(await query("SELECT status FROM pending_actions WHERE id = $1", [pendingActionId]))
      .toEqual([{ status: "discarded" }]);
    expect(await query("SELECT booked FROM slots WHERE id = $1", [slot.id])).toEqual([{ booked: false }]);
    expect(await query("SELECT id FROM appointments WHERE slot_id = $1", [slot.id])).toEqual([]);
  });

  it("expires a pending booking after ten minutes", async () => {
    const [slot] = await query<{ id: number }>(
      "SELECT id FROM slots WHERE starts_at > now() AND booked = false ORDER BY id LIMIT 1",
    );
    if (!slot) throw new Error("Missing future test slot");

    const proposal = await execTool(ctx, { name: "book_appointment", args: { slotId: slot.id } });
    const { pendingActionId } = proposal;
    if (pendingActionId === undefined) throw new Error("Missing pending request");
    await query("UPDATE pending_actions SET created_at = now() - interval '11 minutes' WHERE id = $1", [pendingActionId]);

    expect(await confirmPending(ctx, pendingActionId)).toEqual({
      ok: false,
      error: "This booking request expired. Please choose a slot again.",
    });
    expect(await query("SELECT status FROM pending_actions WHERE id = $1", [pendingActionId]))
      .toEqual([{ status: "expired" }]);
    expect(await query("SELECT booked FROM slots WHERE id = $1", [slot.id])).toEqual([{ booked: false }]);
    expect(await query("SELECT id FROM appointments WHERE slot_id = $1", [slot.id])).toEqual([]);
  });

  it("lists only the current patient's appointments", async () => {
    const [firstSlot, secondSlot] = await query<{ id: number }>(
      "SELECT id FROM slots WHERE starts_at > now() AND booked = false ORDER BY id LIMIT 2",
    );
    if (!firstSlot || !secondSlot) throw new Error("Missing future test slots");
    const [otherPatient] = await query<{ id: number }>(
      "INSERT INTO patients (name) VALUES ('Appointment list test patient') RETURNING id",
    );
    if (!otherPatient) throw new Error("Missing other patient");
    const otherCtx = { userId: otherPatient.id };

    try {
      expect(await execTool(otherCtx, { name: "list_my_appointments" })).toMatchObject({
        response: { result: [] },
      });
      expect(await bookAppointment.run(ctx, { slotId: firstSlot.id })).toMatchObject({ ok: true });
      expect(await bookAppointment.run(otherCtx, { slotId: secondSlot.id })).toMatchObject({ ok: true });
      const [first] = await query<{ id: number }>("SELECT id FROM appointments WHERE slot_id = $1", [firstSlot.id]);
      const [second] = await query<{ id: number }>("SELECT id FROM appointments WHERE slot_id = $1", [secondSlot.id]);

      expect((await execTool(ctx, { name: "list_my_appointments" })).response).toEqual({
        result: [{ appointmentId: first?.id, doctor: expect.any(String), time: expect.any(String) }],
      });
      expect((await execTool(otherCtx, { name: "list_my_appointments", args: { patientId: ctx.userId } })).response)
        .toEqual({ result: [{ appointmentId: second?.id, doctor: expect.any(String), time: expect.any(String) }] });
    } finally {
      await query("DELETE FROM appointments WHERE patient_id = $1", [otherCtx.userId]);
      await query("UPDATE slots SET booked = false WHERE id = $1", [secondSlot.id]);
      await query("DELETE FROM patients WHERE id = $1", [otherCtx.userId]);
    }
  });
});
