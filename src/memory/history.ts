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

export async function loadSessionHistory(patientId: number, sessionId: string): Promise<Content[]> {
  const rows = await query<{ content: Content | null }>(
    `SELECT m.content
     FROM sessions s
     LEFT JOIN messages m ON m.session_id = s.id
     WHERE s.id = $1 AND s.patient_id = $2
     ORDER BY m.id`,
    [sessionId, patientId],
  );
  if (rows.length === 0) throw new Error("Session not found.");
  return rows.flatMap(({ content }) => content === null ? [] : [content]);
}
