import { ai, SYSTEM } from "./llm.js";
import { config } from "./config.js";
import { GetSlotsArgs, getSlotsDef, getSlots } from "./tools/getSlots.js";

const question = process.argv[2] ?? "Is doctor 1 free on 2026-12-01?";
const contents: any[] = [{ role: "user", parts: [{ text: question }] }];

console.log(`Asking: "${question}"\n`);

const res = await ai.models.generateContent({
  model: config.MODEL,
  contents,
  config: {
    systemInstruction: SYSTEM,
    tools: [{ functionDeclarations: [getSlotsDef] }],
  },
});

const functionCalls = res.functionCalls;

if (functionCalls && functionCalls.length > 0) {
  console.log("Model requested tool call:", functionCalls[0].name, JSON.stringify(functionCalls[0].args));

  contents.push(res.candidates![0].content);

  const toolResponses: any[] = [];
  for (const call of functionCalls) {
    const parsed = GetSlotsArgs.safeParse(call.args);
    if (!parsed.success) {
      toolResponses.push({
        functionResponse: {
          name: call.name,
          response: { error: "Invalid arguments: " + parsed.error.message },
        },
      });
      continue;
    }

    const slots = await getSlots(parsed.data);
    toolResponses.push({
      functionResponse: {
        name: call.name,
        response: { availableSlots: slots },
      },
    });
  }

  contents.push({ role: "user", parts: toolResponses });

  const finalRes = await ai.models.generateContent({
    model: config.MODEL,
    contents,
    config: {
      systemInstruction: SYSTEM,
      tools: [{ functionDeclarations: [getSlotsDef] }],
    },
  });

  console.log("\nFinal Answer:\n" + finalRes.text);
} else {
  console.log("No tool needed. Direct Answer:\n" + res.text);
}
