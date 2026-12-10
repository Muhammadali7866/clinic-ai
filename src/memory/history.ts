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

export type SessionContext = {
  summary: string | null;
  summarizedThrough: number;
  messages: { id: number; content: Content }[];
};

export async function loadSessionContext(patientId: number, sessionId: string): Promise<SessionContext> {
  const rows = await query<{
    summary: string | null;
    summarized_through: number;
    id: number | null;
    content: Content | null;
  }>(
    `SELECT s.summary, s.summarized_through, m.id, m.content
     FROM sessions s
     LEFT JOIN messages m ON m.session_id = s.id AND m.id > s.summarized_through
     WHERE s.id = $1 AND s.patient_id = $2
     ORDER BY m.id`,
    [sessionId, patientId],
  );
  if (rows.length === 0) throw new Error("Session not found.");
  return {
    summary: rows[0]!.summary,
    summarizedThrough: rows[0]!.summarized_through,
    messages: rows.flatMap(({ id, content }) => id === null || content === null ? [] : [{ id, content }]),
  };
}

export async function saveSessionSummary(
  patientId: number,
  sessionId: string,
  expectedThrough: number,
  through: number,
  summary: string,
): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE sessions SET summary = $1, summarized_through = $2
     WHERE id = $3 AND patient_id = $4 AND summarized_through = $5 AND $2 > $5
     RETURNING id`,
    [summary, through, sessionId, patientId, expectedThrough],
  );
  return rows.length === 1;
}
