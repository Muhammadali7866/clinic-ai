import { randomUUID } from "node:crypto";
import { GenerateContentResponse } from "@google/genai";
import type { Content } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { query } from "../src/db.js";
import { ai } from "../src/llm.js";
import { createSession, loadSessionContext, loadSessionHistory, saveMessages } from "../src/memory/history.js";
import { extractPreferences, forgetPreferences, listPreferences, rankPreferences, rememberPreferences } from "../src/memory/preferences.js";
import { summarizableCount, summarizeSession } from "../src/memory/summary.js";

function conversation(): Content[] {
  return Array.from({ length: 6 }, (_, turn) => [
    { role: "user", parts: [{ text: `Question ${turn}` }] },
    { role: "model", parts: [{ functionCall: { id: `call-${turn}`, name: "get_slots", args: {} } }] },
    { role: "user", parts: [{ functionResponse: { id: `call-${turn}`, name: "get_slots", response: { result: [] } } }] },
    { role: "model", parts: [{ text: `Answer ${turn}` }] },
  ] as Content[]).flat();
}

describe("session summaries", () => {
  it("summarizes only complete older turns and keeps recent tool exchanges", () => {
    const history = conversation();
    expect(summarizableCount(history)).toBe(8);
    expect(history.slice(8)[0]?.parts?.[0]?.text).toBe("Question 2");
    expect(summarizableCount(history.slice(8))).toBe(0);
  });

  it("saves a summary cutoff and resumes with only recent messages", async () => {
    const sessionId = randomUUID();
    const history = conversation();
    await createSession(1, sessionId);
    await saveMessages(sessionId, history);

    const response = new GenerateContentResponse();
    response.candidates = [{ content: { role: "model", parts: [{ text: "The patient asked about slots; no booking was confirmed." }] } }];
    const model = vi.spyOn(ai.models, "generateContent").mockResolvedValueOnce(response);
    try {
      expect(await summarizeSession(1, sessionId)).toBe(true);
      const context = await loadSessionContext(1, sessionId);
      expect(context.summary).toContain("no booking was confirmed");
      expect(context.summarizedThrough).toBeGreaterThan(0);
      expect(context.messages.map(({ content }) => content)).toEqual(history.slice(8));
      expect(await loadSessionHistory(1, sessionId)).toEqual(history);
      await expect(loadSessionContext(2, sessionId)).rejects.toThrow("Session not found.");
    } finally {
      model.mockRestore();
      await query("DELETE FROM sessions WHERE id = $1", [sessionId]);
    }
  });
});

describe("patient preferences", () => {
  it("accepts stated preferences and drops sensitive details", async () => {
    const response = new GenerateContentResponse();
    response.candidates = [{ content: { role: "model", parts: [{ text: JSON.stringify({ preferences: [
      { category: "appointment_time", value: "Prefers appointments after 6pm" },
      { category: "communication", value: "Email me at patient@example.com" },
    ] }) }] } }];
    const model = vi.spyOn(ai.models, "generateContent").mockResolvedValueOnce(response);
    try {
      expect(await extractPreferences(["I prefer appointments after 6pm."]))
        .toEqual([{ category: "appointment_time", value: "Prefers appointments after 6pm" }]);
    } finally {
      model.mockRestore();
    }
  });

  it("only ranks preferences belonging to the patient", async () => {
    const vector = [1, ...Array<number>(383).fill(0)];
    const [patient] = await query<{ id: number }>(
      "INSERT INTO patients (name) VALUES ('Preference test patient') RETURNING id",
    );
    if (!patient) throw new Error("Could not create preference test patient");
    const patientId = patient.id;
    await query(
      `INSERT INTO patient_preferences (patient_id, category, value, embedding)
       VALUES ($1, 'appointment_time', 'Prefers evening appointments', $2::vector)`,
      [patientId, JSON.stringify(vector)],
    );
    try {
      expect(await rankPreferences(patientId, vector)).toContain("Prefers evening appointments");
      expect(await rankPreferences(999, vector)).toEqual([]);
    } finally {
      await query("DELETE FROM patients WHERE id = $1", [patientId]);
    }
  });

  it("forgets only this patient's preferences and cannot recreate them from old chat", async () => {
    const patients = await query<{ id: number }>(
      "INSERT INTO patients (name) VALUES ('Forget test A'), ('Forget test B') RETURNING id",
    );
    const first = patients[0]?.id;
    const second = patients[1]?.id;
    if (!first || !second) throw new Error("Could not create forget test patients");
    const sessionId = randomUUID();
    const vector = [1, ...Array<number>(383).fill(0)];
    try {
      await createSession(first, sessionId);
      await saveMessages(sessionId, [{ role: "user", parts: [{ text: "I prefer evening appointments." }] }]);
      for (const patientId of [first, second]) {
        await query(
          `INSERT INTO patient_preferences (patient_id, category, value, embedding)
           VALUES ($1, 'appointment_time', 'Prefers evening appointments', $2::vector)`,
          [patientId, JSON.stringify(vector)],
        );
      }
      expect(await forgetPreferences(first)).toBe(1);
      expect(await listPreferences(first)).toEqual([]);
      expect(await rankPreferences(first, vector)).toEqual([]);
      expect(await listPreferences(second)).toHaveLength(1);
      expect(await rememberPreferences(first, sessionId)).toBe(0);
      await expect(rememberPreferences(second, sessionId)).rejects.toThrow("Session not found.");
    } finally {
      await query("DELETE FROM sessions WHERE id = $1", [sessionId]);
      await query("DELETE FROM patients WHERE id = ANY($1::int[])", [[first, second]]);
    }
  });
});
