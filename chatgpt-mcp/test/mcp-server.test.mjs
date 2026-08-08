import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createZoteroMcpServer } from "../src/mcp-server.mjs";

test("advertises live Zotero tools and forwards tool calls through MCP", async (t) => {
  const bridge = {
    listTools: async () => [
      {
        name: "zotero_search_pdf",
        description: "Search the selected PDF",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        requiresApproval: false,
      },
      {
        name: "zotero_annotate_passage",
        description: "Write a PDF highlight",
        inputSchema: { type: "object", properties: {} },
        requiresApproval: true,
      },
    ],
    callTool: async (name, args) => ({
      output: `${name}:${args.query}`,
      summary: "one passage",
    }),
  };
  const server = createZoteroMcpServer(bridge);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const listed = await client.listTools();
  const called = await client.callTool({
    name: "zotero_search_pdf",
    arguments: { query: "transformer" },
  });

  assert.deepEqual(
    listed.tools.map((tool) => ({
      name: tool.name,
      readOnlyHint: tool.annotations?.readOnlyHint,
      destructiveHint: tool.annotations?.destructiveHint,
    })),
    [
      {
        name: "zotero_search_pdf",
        readOnlyHint: true,
        destructiveHint: false,
      },
      {
        name: "zotero_annotate_passage",
        readOnlyHint: false,
        destructiveHint: true,
      },
    ],
  );
  assert.equal(called.isError, false);
  assert.deepEqual(called.content, [
    {
      type: "text",
      text: "zotero_search_pdf:transformer",
    },
  ]);
});

test("maps bridge failures to MCP tool errors instead of crashing", async (t) => {
  const bridge = {
    listTools: async () => [
      {
        name: "zotero_get_full_pdf",
        description: "Read PDF",
        inputSchema: { type: "object", properties: {} },
        requiresApproval: false,
      },
    ],
    callTool: async () => ({ output: "No PDF selected", isError: true }),
  };
  const server = createZoteroMcpServer(bridge);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  t.after(async () => {
    await client.close();
    await server.close();
  });

  const result = await client.callTool({
    name: "zotero_get_full_pdf",
    arguments: {},
  });

  assert.equal(result.isError, true);
  assert.deepEqual(result.content, [{ type: "text", text: "No PDF selected" }]);
});
