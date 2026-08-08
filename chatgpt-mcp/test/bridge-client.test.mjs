import assert from "node:assert/strict";
import test from "node:test";
import {
  BridgeConnectionError,
  ZoteroBridgeClient,
} from "../src/bridge-client.mjs";

const ENDPOINT = "http://127.0.0.1:23119/zotero-ai-sidebar/mcp-bridge/v1";
const TOKEN = "zai_bridge_token_abcdefghijklmnopqrstuvwxyz";

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test("pairs once and authenticates later bridge requests", async () => {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    const payload = JSON.parse(options.body);
    if (payload.action === "pair") {
      return response(200, { ok: true, token: TOKEN, allowWrites: false });
    }
    return response(200, {
      ok: true,
      tools: [
        {
          name: "zotero_get_current_item",
          description: "Read the selected item",
          inputSchema: { type: "object", properties: {} },
          requiresApproval: false,
        },
      ],
    });
  };
  const client = new ZoteroBridgeClient({ endpoint: ENDPOINT, fetch });

  const first = await client.listTools();
  const second = await client.listTools();

  assert.equal(first[0].name, "zotero_get_current_item");
  assert.deepEqual(second, first);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.authorization, undefined);
  assert.equal(calls[1].options.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[2].options.headers.authorization, `Bearer ${TOKEN}`);
});

test("uses a supplied token without pairing", async () => {
  const calls = [];
  const fetch = async (_url, options) => {
    calls.push(options);
    return response(200, { ok: true, tools: [] });
  };
  const client = new ZoteroBridgeClient({
    endpoint: ENDPOINT,
    token: TOKEN,
    fetch,
  });

  await client.listTools();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
});

test("calls a Zotero tool and preserves model-readable tool errors", async () => {
  const payloads = [];
  const fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    payloads.push(payload);
    if (payload.action === "pair") {
      return response(200, { ok: true, token: TOKEN });
    }
    return response(200, {
      ok: true,
      result: { output: "No PDF is open.", isError: true },
    });
  };
  const client = new ZoteroBridgeClient({ endpoint: ENDPOINT, fetch });

  const result = await client.callTool("zotero_get_reader_pdf_text", {
    start: 0,
    end: 100,
  });

  assert.deepEqual(payloads[1], {
    action: "tools/call",
    name: "zotero_get_reader_pdf_text",
    arguments: { start: 0, end: 100 },
  });
  assert.deepEqual(result, { output: "No PDF is open.", isError: true });
});

test("surfaces pairing denial and unreachable Zotero with actionable errors", async () => {
  const denied = new ZoteroBridgeClient({
    endpoint: ENDPOINT,
    fetch: async () => response(403, { ok: false, error: "Pairing denied" }),
  });
  await assert.rejects(
    denied.listTools(),
    (error) =>
      error instanceof BridgeConnectionError &&
      error.message.includes("Pairing denied"),
  );

  const offline = new ZoteroBridgeClient({
    endpoint: ENDPOINT,
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(
    offline.listTools(),
    (error) =>
      error instanceof BridgeConnectionError &&
      error.message.includes("Zotero is running"),
  );
});

test("re-pairs once when Zotero rotates the token", async () => {
  let pairCount = 0;
  let listCount = 0;
  const fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    if (payload.action === "pair") {
      pairCount += 1;
      return response(200, { ok: true, token: `${TOKEN}_${pairCount}` });
    }
    listCount += 1;
    if (listCount === 2) {
      return response(401, { ok: false, error: "Pair again" });
    }
    return response(200, { ok: true, tools: [] });
  };
  const client = new ZoteroBridgeClient({ endpoint: ENDPOINT, fetch });

  await client.listTools();
  await client.listTools();

  assert.equal(pairCount, 2);
  assert.equal(listCount, 3);
});
