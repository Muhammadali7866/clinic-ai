import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";

const { values } = parseArgs({
  options: {
    specialty: { type: "string" },
    doctor: { type: "string" },
    date: { type: "string" },
    question: { type: "string" },
  },
});
const { specialty, doctor, date, question } = values;
const searches = [specialty, doctor, question].filter((value) => value !== undefined);
if (searches.length > 1 || (date !== undefined && doctor === undefined)) {
  console.error("Choose one of --specialty, --doctor, or --question. Use --date only with --doctor.");
  process.exit(1);
}

const client = new Client({ name: "clinic-ai-test-client", version: "1.0.0" });
const serverPath = fileURLToPath(new URL("./server.ts", import.meta.url));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--experimental-strip-types", serverPath],
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  ...(process.env.DATABASE_URL === undefined ? {} : { env: { DATABASE_URL: process.env.DATABASE_URL } }),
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
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await client.close();
}
