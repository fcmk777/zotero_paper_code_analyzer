#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ZoteroBridgeClient } from "./bridge-client.mjs";
import { parseCliArgs, startStreamableHttpServer } from "./cli-runtime.mjs";
import { createZoteroMcpServer } from "./mcp-server.mjs";

async function main() {
  const options = parseCliArgs(process.argv.slice(2), process.env);
  const bridge = new ZoteroBridgeClient({
    endpoint: options.bridgeEndpoint,
    token: options.token,
  });

  if (options.transport === "stdio") {
    const server = createZoteroMcpServer(bridge);
    await server.connect(new StdioServerTransport());
    console.error(
      "Zotero AI Sidebar MCP is ready on stdio. Zotero will request pairing on first tool discovery.",
    );
    return;
  }

  const listener = await startStreamableHttpServer({
    bridge,
    host: options.host,
    port: options.port,
  });
  console.error(`Zotero AI Sidebar MCP listening at ${listener.url}`);

  const shutdown = async () => {
    await listener.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
