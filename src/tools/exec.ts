import { byName } from "./registry.js";
import type { Ctx } from "./types.js";

export async function execTool(
  ctx: Ctx,
  block: { id?: string; name: string; input?: unknown; args?: unknown },
) {
  const tool = byName.get(block.name);
  if (!tool) {
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: `Unknown tool ${block.name}`,
      response: { error: `Unknown tool ${block.name}` },
    };
  }

  const rawArgs = block.input ?? block.args;
  const parsed = tool.schema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: "Invalid arguments: " + parsed.error.message,
      response: { error: "Invalid arguments: " + parsed.error.message },
    };
  }

  try {
    const out = await tool.run(ctx, parsed.data);
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: false,
      content: JSON.stringify(out),
      response: { result: out },
    };
  } catch (e) {
    console.error("tool failed", block.name, e);
    return {
      type: "tool_result" as const,
      tool_use_id: block.id,
      is_error: true,
      content: "The tool failed. Try again or hand off to a human.",
      response: { error: "The tool failed. Try again or hand off to a human." },
    };
  }
}
