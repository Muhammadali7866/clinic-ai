import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { bookingArgs } from "../tools/bookAppointment.ts";
import { findSlots, getSlots } from "../tools/getSlots.ts";
import { listMyAppointments } from "../tools/listMyAppointments.ts";
import { findDoctors, searchDoctors } from "../tools/searchDoctors.ts";
import { findPolicyPassages, searchPolicies } from "../tools/searchPolicies.ts";
import { localPatientContext, verifyLocalPatient } from "./patient.ts";

const localPatient = localPatientContext();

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

  if (localPatient) {
    server.registerTool(
      listMyAppointments.name,
      {
        description: listMyAppointments.description,
        inputSchema: listMyAppointments.schema.strict(),
        annotations: { readOnlyHint: true },
      },
      () => readResult(listMyAppointments.name, async () => {
        await verifyLocalPatient(localPatient);
        return listMyAppointments.run(localPatient);
      }),
    );
    server.registerTool(
      "propose_booking",
      {
        description: "Propose a booking for a slot selected by the current patient. Returns a pending request for the patient to review locally.",
        inputSchema: bookingArgs.strict(),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      },
      async (args) => {
        try {
          await verifyLocalPatient(localPatient);
          const { execTool } = await import("../tools/exec.ts");
          const result = await execTool(localPatient, { name: "book_appointment", args });
          return {
            isError: result.is_error,
            content: [{ type: "text", text: result.content }],
          };
        } catch (error) {
          console.error("MCP booking proposal failed:", error);
          return {
            isError: true,
            content: [{ type: "text", text: "The clinic could not prepare a booking proposal." }],
          };
        }
      },
    );
  }

  return server;
});
