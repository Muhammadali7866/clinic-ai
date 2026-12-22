import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const { values } = parseArgs({ options: { specialty: { type: "string" } } });
const client = new Client({ name: "clinic-ai-test-client", version: "1.0.0" });
const serverPath = fileURLToPath(new URL("./server.ts", import.meta.url));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--experimental-strip-types", serverPath],
  cwd: fileURLToPath(new URL("../../", import.meta.url)),
  ...(process.env.DATABASE_URL === undefined ? {} : { env: { DATABASE_URL: process.env.DATABASE_URL } }),
});

try {
  await client.connect(transport);
  const server = client.getServerVersion();
  if (server?.name !== "clinic-ai") throw new Error("Expected to connect to clinic-ai.");

  await client.ping();
  console.log(`Connected to ${server.name} (v${server.version}). Ping succeeded.`);
  if (values.specialty !== undefined) {
    const { tools } = await client.listTools();
    console.log("Available tools:", tools.map(({ name }) => name).join(", "));
    if (!tools.some(({ name }) => name === "search_doctors")) throw new Error("search_doctors is missing.");

    const result = await client.callTool({
      name: "search_doctors",
      arguments: { specialty: values.specialty },
    });
    for (const item of result.content) {
      if (item.type === "text") console.log(item.text);
    }
    if (result.isError) process.exitCode = 1;
  }
} finally {
  await client.close();
}
