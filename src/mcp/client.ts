import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";
import { clinicId } from "./patient.ts";

const { values } = parseArgs({
  options: {
    specialty: { type: "string" },
    doctor: { type: "string" },
    date: { type: "string" },
    question: { type: "string" },
    appointments: { type: "boolean" },
    "propose-slot": { type: "string" },
  },
});
const { specialty, doctor, date, question, appointments, "propose-slot": proposeSlot } = values;
const searches = [specialty, doctor, question, proposeSlot, appointments || undefined]
  .filter((value) => value !== undefined);
if (searches.length > 1 || (date !== undefined && doctor === undefined)) {
  console.error("Choose one of --specialty, --doctor, --question, --appointments, or --propose-slot. Use --date only with --doctor.");
  process.exit(1);
}

const client = new Client({ name: "clinic-ai-test-client", version: "1.0.0" });
const serverPath = fileURLToPath(new URL("./server.ts", import.meta.url));
const env: Record<string, string> = {};
for (const name of ["DATABASE_URL", "MCP_DEMO_PATIENT_ID"]) {
  const value = process.env[name];
  if (value !== undefined) env[name] = value;
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--experimental-strip-types", serverPath],
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  env,
});

async function callTool(name: string, args: Record<string, string | number>) {
  const result = await client.callTool({ name, arguments: args }, { timeout: 180_000 });
  const text = result.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
  if (result.isError) throw new Error(text || `${name} failed.`);
  console.log(`${name}: ${text}`);
  return text;
}

try {
  await client.connect(transport);
  const server = client.getServerVersion();
  if (server?.name !== "clinic-ai") throw new Error("Expected to connect to clinic-ai.");

  await client.ping();
  console.log(`Connected to ${server.name} (v${server.version}). Ping succeeded.`);
  if (searches.length > 0) {
    const { tools } = await client.listTools();
    console.log("Available tools:", tools.map(({ name }) => name).join(", "));
  }
  if (specialty !== undefined) {
    await callTool("search_doctors", { specialty });
  } else if (doctor !== undefined) {
    const text = await callTool("search_doctors", { name: doctor });
    if (date !== undefined) {
      const doctors = z.array(z.object({ id: z.number().int(), name: z.string() })).parse(JSON.parse(text));
      const matches = doctors.filter(({ name }) => name.toLowerCase() === doctor.trim().toLowerCase());
      const [match] = matches;
      if (!match || matches.length !== 1) throw new Error("Use the full name of one doctor from the search results.");
      await callTool("get_slots", { doctorId: match.id, date });
    }
  } else if (question !== undefined) {
    await callTool("search_policies", { question });
  } else if (appointments) {
    await callTool("list_my_appointments", {});
  } else if (proposeSlot !== undefined) {
    const text = await callTool("propose_booking", { slotId: clinicId.parse(Number(proposeSlot)) });
    const { actionId } = z.object({ actionId: clinicId }).parse(JSON.parse(text));
    console.log(`To review this request, run: npm run mcp:review -- ${actionId}`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.close();
}
