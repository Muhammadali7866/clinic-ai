import { GenerateContentResponse } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { checkPolicyAnswer } from "../src/grounding/checkPolicy.js";
import { ai } from "../src/llm.js";

const passages = [{ source: "refund.md", section: "Refunds", text: "Clinic staff review refund requests." }];

function modelJson(value: object): GenerateContentResponse {
  const response = new GenerateContentResponse();
  response.candidates = [{ content: { role: "model", parts: [{ text: JSON.stringify(value) }] } }];
  return response;
}

describe("policy answer check", () => {
  it("accepts a supported paraphrase", async () => {
    const model = vi.spyOn(ai.models, "generateContent").mockResolvedValueOnce(modelJson({ supported: true }));
    try {
      expect(await checkPolicyAnswer("Staff review refund requests. [refund.md]", passages))
        .toEqual({ supported: true });
      expect(model).toHaveBeenCalledOnce();
      expect(model.mock.calls[0]?.[0].config).toMatchObject({
        responseMimeType: "application/json",
        responseSchema: { required: ["supported"] },
        maxOutputTokens: 1024,
      });
    } finally {
      model.mockRestore();
    }
  });

  it("rejects a claim not supported by the passage", async () => {
    const model = vi.spyOn(ai.models, "generateContent")
      .mockResolvedValueOnce(modelJson({ supported: false, reason: "No full refund is promised." }));
    try {
      expect(await checkPolicyAnswer("Everyone gets a full refund. [refund.md]", passages))
        .toMatchObject({ supported: false });
    } finally {
      model.mockRestore();
    }
  });

  it("reads a verdict when Gemini adds text before the JSON", async () => {
    const response = new GenerateContentResponse();
    response.candidates = [{ content: { role: "model", parts: [{ text: 'Here is the JSON {"supported":false,"reason":"The passage does not promise a full refund."}' }] } }];
    const model = vi.spyOn(ai.models, "generateContent").mockResolvedValueOnce(response);
    try {
      expect(await checkPolicyAnswer("Everyone gets a full refund. [refund.md]", passages))
        .toMatchObject({ supported: false });
    } finally {
      model.mockRestore();
    }
  });

  it("rejects an answer when there are no passages", async () => {
    expect(await checkPolicyAnswer("Everyone gets a full refund.", []))
      .toMatchObject({ supported: false });
  });

  it("rejects a citation to a source absent from the retrieved passages", async () => {
    expect(await checkPolicyAnswer("Staff review refund requests. [hours.md]", passages))
      .toMatchObject({ supported: false });
  });
});
