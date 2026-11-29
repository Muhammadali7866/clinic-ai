import { describe, it, expect, beforeEach } from "vitest";
import { query } from "../src/db.js";
import { searchDoctors } from "../src/tools/searchDoctors.js";
import { bookAppointment } from "../src/tools/bookAppointment.js";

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
});
