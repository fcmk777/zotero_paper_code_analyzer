import { createServer as createHttpServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createZoteroMcpServer } from "./mcp-server.mjs";
import { DEFAULT_ZOTERO_BRIDGE_ENDPOINT } from "./bridge-client.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export function parseCliArgs(argv, env = {}) {
  const values = {
    transport: env.ZOTERO_MCP_TRANSPORT || "stdio",
    host: env.ZOTERO_MCP_HOST || "127.0.0.1",
    port: env.ZOTERO_MCP_PORT || "37819",
    bridgeEndpoint:
      env.ZOTERO_AI_BRIDGE_ENDPOINT || DEFAULT_ZOTERO_BRIDGE_ENDPOINT,
    token: env.ZOTERO_AI_BRIDGE_TOKEN || "",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--transport") values.transport = required(flag, value);
    else if (flag === "--host") values.host = required(flag, value);
    else if (flag === "--port") values.port = required(flag, value);
    else if (flag === "--endpoint") {
      values.bridgeEndpoint = required(flag, value);
    } else if (flag === "--token") values.token = required(flag, value);
    else throw new TypeError(`Unknown argument: ${flag}`);
    index += 1;
  }

  if (values.transport !== "stdio" && values.transport !== "http") {
    throw new TypeError("Transport must be stdio or http.");
  }
  if (!LOOPBACK_HOSTS.has(values.host)) {
    throw new TypeError("The MCP HTTP listener must use a loopback host.");
  }
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError("Port must be an integer from 1 to 65535.");
  }

  return {
    transport: values.transport,
    host: values.host,
    port,
    bridgeEndpoint: values.bridgeEndpoint,
    token: values.token.trim(),
  };
}

export async function startStreamableHttpServer({ bridge, host, port }) {
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new TypeError("The MCP HTTP listener must use a loopback host.");
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError("Port must be an integer from 0 to 65535.");
  }

  const httpServer = createHttpServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://${host}`);
    if (url.pathname === "/health") {
      writeJson(response, 200, {
        ok: true,
        name: "zotero-ai-sidebar-chatgpt-mcp",
      });
      return;
    }
    if (url.pathname !== "/mcp") {
      writeJson(response, 404, { error: "Not found" });
      return;
    }
    if (request.method !== "POST") {
      writeJson(response, 405, {
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      });
      return;
    }

    let body;
    try {
      body = await readJsonBody(request);
    } catch (error) {
      writeJson(response, 400, {
        jsonrpc: "2.0",
        error: {
          code: -32700,
          message: error instanceof Error ? error.message : String(error),
        },
        id: null,
      });
      return;
    }

    const mcpServer = createZoteroMcpServer(bridge);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    response.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });
    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch (error) {
      if (!response.headersSent) {
        writeJson(response, 500, {
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : String(error),
          },
          id: null,
        });
      }
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });
  const address = httpServer.address();
  if (!address || typeof address === "string") {
    httpServer.close();
    throw new Error("Unable to resolve the MCP listener address.");
  }
  const displayHost = host === "::1" ? "[::1]" : host;
  const origin = `http://${displayHost}:${address.port}`;
  return {
    url: `${origin}/mcp`,
    healthUrl: `${origin}/health`,
    close: () =>
      new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error("MCP request body is too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Invalid JSON request body.");
  }
}

function writeJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function required(flag, value) {
  if (!value || value.startsWith("--")) {
    throw new TypeError(`${flag} requires a value.`);
  }
  return value;
}
