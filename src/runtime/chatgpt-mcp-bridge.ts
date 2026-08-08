import type { ZoteroAgentToolSession } from "../context/agent-tools";
import type { AgentTool, ToolExecutionResult } from "../providers/types";
import type { ChatGPTBridgeSettings } from "../settings/tool-settings";

export const CHATGPT_BRIDGE_ENDPOINT = "/zotero-ai-sidebar/mcp-bridge/v1";

export interface ChatGPTBridgeClient {
  name: string;
  version?: string;
}

export interface ChatGPTBridgeRequest {
  method: string;
  headers: Record<string, string>;
  data: unknown;
}

export interface ChatGPTBridgeDependencies {
  getSettings(): ChatGPTBridgeSettings;
  confirmPairing(client: ChatGPTBridgeClient): Promise<boolean>;
  createToolSession(): ZoteroAgentToolSession;
}

export interface ChatGPTBridgeResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface ChatGPTBridgeToolDescriptor {
  name: string;
  description: string;
  inputSchema: { [key: string]: unknown };
  requiresApproval: boolean;
}

interface ChatGPTBridgeToolResult extends ToolExecutionResult {
  isError?: boolean;
}

interface BridgeEndpointOptions {
  method: "GET" | "POST";
  pathname: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  data: unknown;
}

let registeredEndpoint: Function | null = null;

export async function processChatGPTBridgeRequest(
  request: ChatGPTBridgeRequest,
  dependencies: ChatGPTBridgeDependencies,
): Promise<ChatGPTBridgeResponse> {
  if (request.method.toUpperCase() !== "POST") {
    return failure(405, "Only POST requests are supported.");
  }

  const settings = dependencies.getSettings();
  if (!settings.enabled) {
    return failure(403, "The ChatGPT MCP bridge is disabled in Zotero.");
  }

  const payload = parsePayload(request.data);
  if (!payload) return failure(400, "The request body must be a JSON object.");
  const action = stringValue(payload.action);

  if (action === "pair") {
    const client = parseClient(payload.client);
    const accepted = await dependencies.confirmPairing(client);
    if (!accepted) return failure(403, "Pairing was denied in Zotero.");
    if (!settings.token) {
      return failure(
        503,
        "The bridge token is not initialized. Reopen Zotero preferences and try again.",
      );
    }
    return {
      status: 200,
      body: {
        ok: true,
        token: settings.token,
        endpoint: CHATGPT_BRIDGE_ENDPOINT,
        allowWrites: settings.allowWrites,
      },
    };
  }

  if (!authorized(request.headers, settings.token)) {
    return failure(401, "Pair this MCP server with Zotero before using tools.");
  }

  if (action !== "tools/list" && action !== "tools/call") {
    return failure(400, "Unsupported bridge action.");
  }

  const session = dependencies.createToolSession();
  try {
    if (action === "tools/list") {
      const tools = session.tools
        .filter(
          (candidate) => settings.allowWrites || !candidate.requiresApproval,
        )
        .map(describeTool);
      return { status: 200, body: { ok: true, tools } };
    }

    const name = stringValue(payload.name);
    if (!name) return failure(400, "tools/call requires a tool name.");
    const target = session.tools.find((candidate) => candidate.name === name);
    if (!target) return failure(404, `Unknown Zotero tool: ${name}`);
    if (target.requiresApproval && !settings.allowWrites) {
      return failure(
        403,
        "Zotero write tools are disabled. Enable them explicitly in plugin preferences.",
      );
    }

    const args = payload.arguments === undefined ? {} : payload.arguments;
    const result = await executeTool(target, args);
    return { status: 200, body: { ok: true, result } };
  } finally {
    session.dispose();
  }
}

export function registerChatGPTMcpBridgeEndpoint(
  dependencies: ChatGPTBridgeDependencies,
): void {
  unregisterChatGPTMcpBridgeEndpoint();

  const Endpoint = class {
    supportedMethods = ["POST"];
    supportedDataTypes = ["application/json"];

    async init(options: BridgeEndpointOptions) {
      const response = await processChatGPTBridgeRequest(
        {
          method: options.method,
          headers: options.headers ?? {},
          data: options.data,
        },
        dependencies,
      );
      return [
        response.status,
        "application/json; charset=utf-8",
        JSON.stringify(response.body),
      ] as [number, string, string];
    }
  };

  Zotero.Server.Endpoints[CHATGPT_BRIDGE_ENDPOINT] = Endpoint;
  registeredEndpoint = Endpoint;
}

export function unregisterChatGPTMcpBridgeEndpoint(): void {
  if (
    registeredEndpoint &&
    Zotero.Server.Endpoints[CHATGPT_BRIDGE_ENDPOINT] === registeredEndpoint
  ) {
    delete Zotero.Server.Endpoints[CHATGPT_BRIDGE_ENDPOINT];
  }
  registeredEndpoint = null;
}

function describeTool(tool: AgentTool): ChatGPTBridgeToolDescriptor {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
    requiresApproval: tool.requiresApproval === true,
  };
}

async function executeTool(
  tool: AgentTool,
  args: unknown,
): Promise<ChatGPTBridgeToolResult> {
  try {
    return await tool.execute(args);
  } catch (error) {
    return {
      output: error instanceof Error ? error.message : String(error),
      isError: true,
    };
  }
}

function parsePayload(data: unknown): Record<string, unknown> | null {
  if (typeof data === "string") {
    if (data.length > 1_000_000) return null;
    try {
      return recordValue(JSON.parse(data));
    } catch {
      return null;
    }
  }
  return recordValue(data);
}

function parseClient(value: unknown): ChatGPTBridgeClient {
  const client = recordValue(value);
  return {
    name: stringValue(client?.name) || "Unknown local MCP client",
    version: stringValue(client?.version) || undefined,
  };
}

function authorized(headers: Record<string, string>, token: string): boolean {
  if (!token) return false;
  const header = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "authorization",
  )?.[1];
  const match =
    typeof header === "string" ? header.match(/^Bearer\s+(.+)$/i) : null;
  return !!match && safeTokenEqual(match[1].trim(), token);
}

function safeTokenEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function failure(status: number, error: string): ChatGPTBridgeResponse {
  return { status, body: { ok: false, error } };
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
