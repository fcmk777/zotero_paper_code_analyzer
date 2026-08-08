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

test("advertises and serves the modern stateless protocol", async (t) => {
  const calls = [];
  const listener = await startStreamableHttpServer({
    bridge: {
      listTools: async () => [
        {
          name: "zotero_get_current_item",
          description: "Read current Zotero item",
          inputSchema: { type: "object", properties: {} },
          requiresApproval: false,
        },
      ],
      callTool: async (name, args) => {
        calls.push({ name, args });
        return { output: "No Zotero item is selected.", isError: true };
      },
    },
    host: "127.0.0.1",
    port: 0,
  });
  t.after(() => listener.close());

  const modernMeta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const postModern = (body, extraHeaders = {}) =>
    fetch(listener.url, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": body.method,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });

  const response = await postModern({
    jsonrpc: "2.0",
    id: "openai-mcp-discover",
    method: "server/discover",
    params: { _meta: modernMeta },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(body.result.supportedVersions, ["2026-07-28", "2025-06-18"]);
  assert.equal(body.result.resultType, "complete");
  assert.deepEqual(body.result._meta, {
    "io.modelcontextprotocol/serverInfo": {
      name: "zotero-ai-sidebar",
      version: "0.1.0",
    },
  });

  const listedResponse = await postModern({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: { _meta: modernMeta },
  });
  const listed = await listedResponse.json();
  assert.equal(listedResponse.status, 200);
  assert.equal(listed.result.resultType, "complete");
  assert.equal(listed.result.tools[0].name, "zotero_get_current_item");

  const calledResponse = await postModern(
    {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "zotero_get_current_item",
        arguments: {},
        _meta: modernMeta,
      },
    },
    { "mcp-name": "zotero_get_current_item" },
  );
  const called = await calledResponse.json();
  assert.equal(calledResponse.status, 200);
  assert.equal(called.result.resultType, "complete");
  assert.equal(called.result.isError, true);
  assert.deepEqual(called.result.content, [
    { type: "text", text: "No Zotero item is selected." },
  ]);
  assert.deepEqual(calls, [{ name: "zotero_get_current_item", args: {} }]);
});

test("rejects mismatched modern protocol headers", async (t) => {
  const listener = await startStreamableHttpServer({
    bridge: {
      listTools: async () => [],
      callTool: async () => ({ output: "" }),
    },
    host: "127.0.0.1",
    port: 0,
  });
  t.after(() => listener.close());

  const response = await fetch(listener.url, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
      "mcp-method": "server/discover",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "openai-mcp-discover",
      method: "server/discover",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.error.code, -32020);
});
