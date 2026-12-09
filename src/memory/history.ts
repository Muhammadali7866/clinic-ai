import type { Content } from "@google/genai";
import { query } from "../db.js";

export async function createSession(patientId: number, sessionId: string): Promise<void> {
  await query(
    "INSERT INTO sessions (id, patient_id) VALUES ($1, $2)",
    [sessionId, patientId],
  );
}

export async function saveMessage(sessionId: string, content: Content): Promise<void> {
  await query(
    "INSERT INTO messages (session_id, content) VALUES ($1, $2)",
    [sessionId, JSON.stringify(content)],
  );
}
