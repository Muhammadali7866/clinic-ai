import { randomUUID } from "node:crypto";
import { GenerateContentResponse } from "@google/genai";
import type { Content } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { query } from "../src/db.js";
import { ai } from "../src/llm.js";
import { createSession, loadSessionContext, loadSessionHistory, saveMessages } from "../src/memory/history.js";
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
