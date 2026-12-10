import type { Content } from "@google/genai";
import { query } from "../db.js";

export async function createSession(patientId: number, sessionId: string): Promise<void> {
  await query(
    "INSERT INTO sessions (id, patient_id) VALUES ($1, $2)",
    [sessionId, patientId],
  );
}

export async function saveMessage(sessionId: string, content: Content): Promise<void> {
  await saveMessages(sessionId, [content]);
}

export async function saveMessages(sessionId: string, messages: Content[]): Promise<void> {
  if (messages.length === 0) return;

  await query(
    `INSERT INTO messages (session_id, content)
     SELECT $1::uuid, content
     FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS entry(content, position)
     ORDER BY position`,
    [sessionId, JSON.stringify(messages)],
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
