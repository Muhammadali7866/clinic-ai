import readline from "node:readline/promises";
import { ai, SYSTEM, costOf, type Msg } from "./llm.js";
import { config } from "./config.js";

const history: Msg[] = [];
let totalCost = 0;

async function chat(text: string): Promise<void> {
  history.push({ role: "user", parts: [{ text }] });

  const stream = await ai.models.generateContentStream({
    model: config.MODEL,
    contents: history,
    config: {
      systemInstruction: SYSTEM,
      maxOutputTokens: 1024,
    },
  });

  let reply = "";
  let usage: any;
  for await (const chunk of stream) {
    const t = chunk.text ?? "";
    process.stdout.write(t);
    reply += t;
    if (chunk.usageMetadata) {
      usage = chunk.usageMetadata;
    }
  }

  history.push({ role: "model", parts: [{ text: reply }] });

  const usage = stream.response.usageMetadata;
  const inputTokens = usage?.promptTokenCount ?? 0;
  const outputTokens = usage?.candidatesTokenCount ?? 0;
  totalCost += costOf(inputTokens, outputTokens);
  console.log(`\n[in ${inputTokens} | out ${outputTokens} | total $${totalCost.toFixed(5)}]`);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
while (true) {
  const line = await rl.question("\nyou> ");
  if (line === "exit") break;
  await chat(line);
}
rl.close();
