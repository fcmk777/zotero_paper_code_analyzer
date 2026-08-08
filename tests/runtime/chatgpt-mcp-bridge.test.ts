import { describe, expect, it, vi } from "vitest";
import type { AgentTool } from "../../src/providers/types";
import {
  CHATGPT_BRIDGE_ENDPOINT,
  processChatGPTBridgeRequest,
  registerChatGPTMcpBridgeEndpoint,
  type ChatGPTBridgeDependencies,
  unregisterChatGPTMcpBridgeEndpoint,
} from "../../src/runtime/chatgpt-mcp-bridge";

const TOKEN = "bridge_token_abcdefghijklmnopqrstuvwxyz";

function tool(
  name: string,
  options: { write?: boolean; output?: string; throws?: boolean } = {},
): AgentTool {
  return {
    name,
    description: `${name} description`,
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
    },
    requiresApproval: options.write === true,
    execute: vi.fn(async () => {
      if (options.throws) throw new Error("tool exploded");
      return {
        output: options.output ?? `${name} result`,
        summary: `${name} summary`,
      };
    }),
  };
}

function dependencies(
  overrides: Partial<ChatGPTBridgeDependencies> = {},
): ChatGPTBridgeDependencies & { dispose: ReturnType<typeof vi.fn> } {
  const dispose = vi.fn();
  return {
    getSettings: () => ({
      enabled: true,
      allowPdfAnnotations: false,
      allowNoteWrites: false,
      allowAnalysisWrites: false,
      token: TOKEN,
    }),
    confirmPairing: vi.fn(async () => true),
    createToolSession: () => ({
      tools: [tool("zotero_read"), tool("zotero_write", { write: true })],
      dispose,
    }),
    dispose,
    ...overrides,
  };
}

function post(
  data: Record<string, unknown>,
  token = TOKEN,
): Parameters<typeof processChatGPTBridgeRequest>[0] {
  return {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    data,
  };
}

describe("ChatGPT MCP bridge request processor", () => {
  it("publishes a stable local endpoint path", () => {
    expect(CHATGPT_BRIDGE_ENDPOINT).toBe("/zotero-ai-sidebar/mcp-bridge/v1");
  });

  it("returns the response tuple expected by Zotero.Server endpoints", async () => {
    vi.stubGlobal("Zotero", { Server: { Endpoints: {} } });
    try {
      registerChatGPTMcpBridgeEndpoint(dependencies());
      const Endpoint = Zotero.Server.Endpoints[CHATGPT_BRIDGE_ENDPOINT] as {
        new (): {
          init(options: {
            method: "POST";
            headers: Record<string, string>;
            data: Record<string, unknown>;
          }): Promise<[number, string, string]>;
        };
      };

      const response = await new Endpoint().init({
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}` },
        data: { action: "tools/list" },
      });

      expect(response[0]).toBe(200);
      expect(response[1]).toBe("application/json; charset=utf-8");
      expect(JSON.parse(response[2])).toMatchObject({
        ok: true,
        tools: [{ name: "zotero_read" }],
      });
    } finally {
      unregisterChatGPTMcpBridgeEndpoint();
      vi.unstubAllGlobals();
    }
  });

  it("rejects all bridge actions while disabled", async () => {
    const deps = dependencies({
      getSettings: () => ({
        enabled: false,
        allowPdfAnnotations: false,
        allowNoteWrites: false,
        allowAnalysisWrites: false,
        token: TOKEN,
      }),
    });

    const response = await processChatGPTBridgeRequest(
      post({ action: "tools/list" }),
      deps,
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ ok: false });
    expect(deps.dispose).not.toHaveBeenCalled();
  });

  it("pairs a local MCP client only after Zotero confirmation", async () => {
    const confirmPairing = vi.fn(async () => true);
    const deps = dependencies({ confirmPairing });

    const response = await processChatGPTBridgeRequest(
      post(
        {
          action: "pair",
          client: { name: "zotero-chatgpt-mcp", version: "0.1.0" },
        },
        "",
      ),
      deps,
    );

    expect(confirmPairing).toHaveBeenCalledWith({
      name: "zotero-chatgpt-mcp",
      version: "0.1.0",
    });
    expect(response).toEqual({
      status: 200,
      body: {
        ok: true,
        token: TOKEN,
        endpoint: CHATGPT_BRIDGE_ENDPOINT,
        permissions: {
          pdfAnnotations: false,
          notes: false,
          analysis: false,
        },
      },
    });
  });

  it("bounds and sanitizes the client identity shown in the pairing prompt", async () => {
    const confirmPairing = vi.fn(async () => true);
    const deps = dependencies({ confirmPairing });

    await processChatGPTBridgeRequest(
      post(
        {
          action: "pair",
          client: {
            name: `\u0000${"x".repeat(120)}`,
            version: `1.0\n${"v".repeat(60)}`,
          },
        },
        "",
      ),
      deps,
    );

    expect(confirmPairing).toHaveBeenCalledWith({
      name: "x".repeat(80),
      version: `1.0 ${"v".repeat(28)}`,
    });
  });

  it("does not reveal the token when pairing is denied", async () => {
    const deps = dependencies({ confirmPairing: vi.fn(async () => false) });

    const response = await processChatGPTBridgeRequest(
      post({ action: "pair", client: { name: "unknown" } }, ""),
      deps,
    );

    expect(response.status).toBe(403);
    expect(JSON.stringify(response.body)).not.toContain(TOKEN);
  });

  it("requires the paired bearer token for tool discovery", async () => {
    const deps = dependencies();

    const missing = await processChatGPTBridgeRequest(
      post({ action: "tools/list" }, ""),
      deps,
    );
    const wrong = await processChatGPTBridgeRequest(
      post({ action: "tools/list" }, "wrong_token_abcdefghijklmnopqrstuvwxyz"),
      deps,
    );

    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
  });

  it("lists only read tools when Zotero write access is disabled", async () => {
    const deps = dependencies();

    const response = await processChatGPTBridgeRequest(
      post({ action: "tools/list" }),
      deps,
    );

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      ok: true,
      tools: [
        {
          name: "zotero_read",
          description: "zotero_read description",
          inputSchema: {
            type: "object",
            properties: { query: { type: "string" } },
          },
          requiresApproval: false,
        },
      ],
    });
    expect(deps.dispose).toHaveBeenCalledOnce();
  });

  it.each([
    {
      setting: "allowPdfAnnotations" as const,
      toolName: "zotero_add_annotation_to_selection",
    },
    {
      setting: "allowPdfAnnotations" as const,
      toolName: "zotero_add_text_annotation_to_selection",
    },
    {
      setting: "allowPdfAnnotations" as const,
      toolName: "zotero_annotate_passage",
    },
    {
      setting: "allowNoteWrites" as const,
      toolName: "zotero_append_to_note",
    },
    {
      setting: "allowAnalysisWrites" as const,
      toolName: "code_bind_repository",
    },
    {
      setting: "allowAnalysisWrites" as const,
      toolName: "code_save_analysis",
    },
    {
      setting: "allowAnalysisWrites" as const,
      toolName: "analysis_save_report",
    },
    {
      setting: "allowAnalysisWrites" as const,
      toolName: "repo_import_github_archive",
    },
    {
      setting: "allowAnalysisWrites" as const,
      toolName: "paper_build_context_digest",
    },
  ])(
    "independently exposes and executes $toolName when $setting is enabled",
    async ({ setting, toolName }) => {
      const read = tool("zotero_read");
      const write = tool(toolName, {
        write: true,
        output: "write saved",
      });
      const dispose = vi.fn();
      const deps = dependencies({
        getSettings: () => ({
          enabled: true,
          allowPdfAnnotations: false,
          allowNoteWrites: false,
          allowAnalysisWrites: false,
          [setting]: true,
          token: TOKEN,
        }),
        createToolSession: () => ({ tools: [read, write], dispose }),
      });

      const listed = await processChatGPTBridgeRequest(
        post({ action: "tools/list" }),
        deps,
      );
      const called = await processChatGPTBridgeRequest(
        post({
          action: "tools/call",
          name: toolName,
          arguments: { text: "exact passage" },
        }),
        deps,
      );

      expect(listed.body).toMatchObject({
        tools: [
          { name: "zotero_read", requiresApproval: false },
          { name: toolName, requiresApproval: true },
        ],
      });
      expect(write.execute).toHaveBeenCalledWith({ text: "exact passage" });
      expect(called).toEqual({
        status: 200,
        body: {
          ok: true,
          result: {
            output: "write saved",
            summary: `${toolName} summary`,
          },
        },
      });
      expect(dispose).toHaveBeenCalledTimes(2);
    },
  );

  it("fails closed for an unclassified future write tool", async () => {
    const futureWrite = tool("future_write_tool", { write: true });
    const deps = dependencies({
      getSettings: () => ({
        enabled: true,
        allowPdfAnnotations: true,
        allowNoteWrites: true,
        allowAnalysisWrites: true,
        token: TOKEN,
      }),
      createToolSession: () => ({
        tools: [tool("zotero_read"), futureWrite],
        dispose: vi.fn(),
      }),
    });

    const listed = await processChatGPTBridgeRequest(
      post({ action: "tools/list" }),
      deps,
    );
    const called = await processChatGPTBridgeRequest(
      post({ action: "tools/call", name: futureWrite.name, arguments: {} }),
      deps,
    );

    expect(listed.body).toMatchObject({
      tools: [{ name: "zotero_read" }],
    });
    expect(called.status).toBe(403);
    expect(called.body).toMatchObject({ ok: false });
    expect(futureWrite.execute).not.toHaveBeenCalled();
  });

  it("blocks a write call even when a stale client still knows its name", async () => {
    const deps = dependencies();

    const response = await processChatGPTBridgeRequest(
      post({ action: "tools/call", name: "zotero_write", arguments: {} }),
      deps,
    );

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ ok: false });
    expect(deps.dispose).toHaveBeenCalledOnce();
  });

  it("returns model-readable errors and always disposes the tool session", async () => {
    const dispose = vi.fn();
    const deps = dependencies({
      createToolSession: () => ({
        tools: [tool("zotero_read", { throws: true })],
        dispose,
      }),
    });

    const response = await processChatGPTBridgeRequest(
      post({ action: "tools/call", name: "zotero_read", arguments: {} }),
      deps,
    );

    expect(response).toEqual({
      status: 200,
      body: {
        ok: true,
        result: { output: "tool exploded", isError: true },
      },
    });
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("rejects unsupported methods, actions, and unknown tools", async () => {
    const deps = dependencies();

    const method = await processChatGPTBridgeRequest(
      { method: "GET", headers: {}, data: {} },
      deps,
    );
    const action = await processChatGPTBridgeRequest(
      post({ action: "unknown" }),
      deps,
    );
    const missing = await processChatGPTBridgeRequest(
      post({ action: "tools/call", name: "missing", arguments: {} }),
      deps,
    );

    expect(method.status).toBe(405);
    expect(action.status).toBe(400);
    expect(missing.status).toBe(404);
  });
});
