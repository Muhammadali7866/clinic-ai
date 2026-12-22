import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { findDoctors, searchDoctors } from "../tools/searchDoctors.ts";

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
    async (args) => {
      try {
        const doctors = await findDoctors(args);
        return { content: [{ type: "text", text: JSON.stringify(doctors) }] };
      } catch (error) {
        console.error("MCP doctor search failed:", error);
        return {
          isError: true,
          content: [{ type: "text", text: "Doctor search is unavailable. Check the clinic database connection." }],
        };
      }
    },
  );

  return server;
});
