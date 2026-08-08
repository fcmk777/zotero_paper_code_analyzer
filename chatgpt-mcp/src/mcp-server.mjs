import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

export const SERVER_INSTRUCTIONS =
  "Use Zotero read tools to inspect the item or PDF currently selected by the user. Only call PDF annotation, Zotero note, report-saving, or repository-import tools after the user explicitly asks for that write. Zotero independently enforces the matching granular permission on every call.";
export const SERVER_INFO = {
  name: "zotero-ai-sidebar",
  version: "0.1.0",
};

export function createZoteroMcpServer(bridge) {
  const server = new Server(SERVER_INFO, {
    capabilities: { tools: { listChanged: false } },
    instructions: SERVER_INSTRUCTIONS,
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: await listBridgeTools(bridge) };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    return callBridgeTool(
      bridge,
      request.params.name,
      request.params.arguments ?? {},
    );
  });

  return server;
}

export async function listBridgeTools(bridge) {
  const tools = await bridge.listTools();
  return tools.map((tool) => ({
    name: tool.name,
    title: titleForTool(tool.name),
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: {
      readOnlyHint: tool.requiresApproval !== true,
      destructiveHint: tool.requiresApproval === true,
      openWorldHint: false,
    },
  }));
}

export async function callBridgeTool(bridge, name, args) {
  try {
    const result = await bridge.callTool(name, args);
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
}

function titleForTool(name) {
  return name
    .split("_")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}
