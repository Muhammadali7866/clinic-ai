import readline from "node:readline/promises";
import { runAgent } from "./agent.js";
import { pool } from "./db.js";

const ctx = { userId: 1 }; // the seeded Test Patient; a real server takes this from the session
const history: any[] = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

while (true) {
  const line = await rl.question("\nyou> ");
  if (line === "exit") break;
  history.push({ role: "user", parts: [{ text: line }] });
  const r = await runAgent(ctx, history);
  console.log("\n" + r.text);
  console.log(
    `[steps ${r.steps} | tools ${r.toolCalls.join(", ") || "none"} | in ${r.inputTokens} out ${r.outputTokens}]`,
  );
}

rl.close();
await pool.end();
