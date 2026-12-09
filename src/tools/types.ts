import type { z } from "zod";
import type { PoolClient } from "pg";

export type Ctx = { userId: number; sessionId?: string };

type ToolDefinition = {
  name: string;
  description: string;
  schema: z.ZodType<any>;
  parameters?: Record<string, any> | null; // null declares a tool with no arguments.
};

export type ReadTool = ToolDefinition & {
  risk: "read";
  run: (ctx: Ctx, args: any) => Promise<unknown>;
};

export type ActionResult =
  | { ok: true; appointmentId: number }
  | { ok: true; cancelledAppointmentId: number }
  | { ok: true; caseId: number }
  | { ok: false; error: string };

export type WriteTool = ToolDefinition & {
  risk: "write";
  describeAction: (ctx: Ctx, args: any) => Promise<string | undefined>;
  execute: (client: PoolClient, ctx: Ctx, args: any) => Promise<ActionResult>;
};

export type Tool = ReadTool | WriteTool;
