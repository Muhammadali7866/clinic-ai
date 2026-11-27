import { GoogleGenAI } from "@google/genai";
import { config } from "./config.js";

export const ai = new GoogleGenAI({
  apiKey: config.GEMINI_API_KEY,
  httpOptions: { apiVersion: "v1beta" },
});

export type Msg = { role: "user" | "model"; parts: [{ text: string }] };

export const SYSTEM = `You are the assistant for Greenfield Clinic.
Be brief and polite. If you do not know something, say so.
Never give medical diagnoses.`;

export function costOf(inputTokens: number, outputTokens: number): number {
  return (
    (inputTokens * config.INPUT_PRICE_PER_M + outputTokens * config.OUTPUT_PRICE_PER_M) / 1_000_000
  );
}
