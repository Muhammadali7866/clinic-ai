import { query } from "../db.js";

export async function createSession(patientId: number, sessionId: string): Promise<void> {
  await query(
    "INSERT INTO sessions (id, patient_id) VALUES ($1, $2)",
    [sessionId, patientId],
  );
}
