import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

export function createZoteroMcpServer(bridge) {
  const server = new Server(
    {
      name: "zotero-ai-sidebar",
      version: "0.1.0",
    },
    {
      capabilities: { tools: { listChanged: false } },
      instructions:
        "Use Zotero read tools to inspect the item or PDF currently selected by the user. Only call annotation or note tools after the user explicitly asks to write in Zotero; Zotero enforces its own write switch.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await bridge.listTools();
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        title: titleForTool(tool.name),
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          readOnlyHint: tool.requiresApproval !== true,
          destructiveHint: tool.requiresApproval === true,
          openWorldHint: false,
        },
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const result = await bridge.callTool(
        request.params.name,
        request.params.arguments ?? {},
      );
      return {
        content: [{ type: "text", text: String(result.output ?? "") }],
        isError: result.isError === true,
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: error instanceof Error ? error.message : String(error),
          },
        ],
        isError: true,
      };
    }
  });

  return server;
}

function titleForTool(name) {
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}
