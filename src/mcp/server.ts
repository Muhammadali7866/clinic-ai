import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { findSlots, getSlots } from "../tools/getSlots.ts";
import { findDoctors, searchDoctors } from "../tools/searchDoctors.ts";
import { findPolicyPassages, searchPolicies } from "../tools/searchPolicies.ts";

async function readResult(toolName: string, read: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await read()) }] };
  } catch (error) {
    console.error(`MCP ${toolName} failed:`, error);
    return {
      isError: true,
      content: [{ type: "text" as const, text: `The clinic could not complete ${toolName}.` }],
    };
  }
}

serveStdio(() => {
  const server = new McpServer({
    name: "clinic-ai",
    version: "1.0.0",
  });

  server.registerTool(
    searchDoctors.name,
    {
      description: searchDoctors.description,
      inputSchema: searchDoctors.schema,
      annotations: { readOnlyHint: true },
    },
    (args) => readResult(searchDoctors.name, () => findDoctors(args)),
  );
  server.registerTool(
    getSlots.name,
    {
      description: getSlots.description,
      inputSchema: getSlots.schema,
      annotations: { readOnlyHint: true },
    },
    (args) => readResult(getSlots.name, () => findSlots(args)),
  );
  server.registerTool(
    searchPolicies.name,
    {
      description: searchPolicies.description,
      inputSchema: searchPolicies.schema,
      annotations: { readOnlyHint: true },
    },
    (args) => readResult(searchPolicies.name, () => findPolicyPassages(args)),
  );

  return server;
});
