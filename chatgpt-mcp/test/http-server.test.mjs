import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  parseCliArgs,
  startStreamableHttpServer,
} from "../src/cli-runtime.mjs";

test("parses safe stdio and loopback HTTP options", () => {
  assert.deepEqual(parseCliArgs([]), {
    transport: "stdio",
    host: "127.0.0.1",
    port: 37819,
    bridgeEndpoint: "http://127.0.0.1:23119/zotero-ai-sidebar/mcp-bridge/v1",
    token: "",
  });
  assert.deepEqual(
    parseCliArgs([
      "--transport",
      "http",
      "--host",
      "localhost",
      "--port",
      "39001",
      "--token",
      "zai_bridge_token_abcdefghijklmnopqrstuvwxyz",
    ]),
    {
      transport: "http",
      host: "localhost",
      port: 39001,
      bridgeEndpoint: "http://127.0.0.1:23119/zotero-ai-sidebar/mcp-bridge/v1",
      token: "zai_bridge_token_abcdefghijklmnopqrstuvwxyz",
    },
  );
  assert.throws(
    () => parseCliArgs(["--transport", "http", "--host", "0.0.0.0"]),
    /loopback/i,
  );
  assert.throws(() => parseCliArgs(["--port", "70000"]), /port/i);
});

test("serves a stateless Streamable HTTP MCP endpoint on loopback", async (t) => {
  const bridge = {
    listTools: async () => [
      {
        name: "zotero_get_current_item",
        description: "Read current Zotero item",
        inputSchema: { type: "object", properties: {} },
        requiresApproval: false,
      },
    ],
    callTool: async () => ({ output: "Current item: Test Paper" }),
  };
  const listener = await startStreamableHttpServer({
    bridge,
    host: "127.0.0.1",
    port: 0,
  });
  t.after(() => listener.close());

  const health = await fetch(listener.healthUrl).then((response) =>
    response.json(),
  );
  assert.deepEqual(health, {
    ok: true,
    name: "zotero-ai-sidebar-chatgpt-mcp",
  });

  const client = new Client({ name: "http-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(listener.url)),
  );
  t.after(() => client.close());

  const listed = await client.listTools();
  const called = await client.callTool({
    name: "zotero_get_current_item",
    arguments: {},
  });

  assert.equal(listed.tools[0].name, "zotero_get_current_item");
  assert.deepEqual(called.content, [
    { type: "text", text: "Current item: Test Paper" },
  ]);
});
