import type { z } from "zod";

export type Ctx = { userId: number };

export type Tool = {
  name: string;
  description: string;
  schema: z.ZodType<any>;
  parameters?: Record<string, any> | null; // null declares a tool with no arguments.
  risk: "read" | "write";
  run: (ctx: Ctx, args: any) => Promise<unknown>;
};
