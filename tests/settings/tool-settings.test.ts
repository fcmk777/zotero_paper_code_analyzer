import { describe, expect, it, vi } from "vitest";
import type { PrefsStore } from "../../src/settings/storage";
import {
  DEFAULT_TOOL_SETTINGS,
  ensureChatGPTBridgeToken,
  loadToolSettings,
  saveToolSettings,
} from "../../src/settings/tool-settings";

function memPrefs(): PrefsStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key),
    set: (key, value) => map.set(key, value),
  };
}

describe("tool settings storage", () => {
  it("returns defaults for missing or invalid values", () => {
    expect(loadToolSettings(memPrefs())).toEqual(DEFAULT_TOOL_SETTINGS);
    const prefs = memPrefs();
    prefs.set("extensions.zotero-ai-sidebar.toolSettings", "{broken");
    expect(loadToolSettings(prefs)).toEqual(DEFAULT_TOOL_SETTINGS);
  });

  it("round trips configured web and arxiv MCP settings", () => {
    const prefs = memPrefs();
    saveToolSettings(prefs, {
      webSearchMode: "live",
      mcpServers: [],
      githubToken: "github_pat_test",
      annotationColorGuide: "custom guide",
      chatgptBridge: {
        enabled: true,
        allowPdfAnnotations: true,
        allowNoteWrites: false,
        allowAnalysisWrites: true,
        token: "bridge_token_1234567890",
      },
      arxivMcp: {
        enabled: true,
        serverLabel: "arxiv-search",
        serverUrl: "https://example.test/mcp",
        allowedTools: ["search", "fetch_pdf"],
        requireApproval: "always",
      },
    });
    expect(loadToolSettings(prefs)).toEqual({
      webSearchMode: "live",
      mcpServers: [],
      githubToken: "github_pat_test",
      annotationColorGuide: "custom guide",
      textAnnotationFontSize: DEFAULT_TOOL_SETTINGS.textAnnotationFontSize,
      chatgptBridge: {
        enabled: true,
        allowPdfAnnotations: true,
        allowNoteWrites: false,
        allowAnalysisWrites: true,
        token: "bridge_token_1234567890",
      },
      arxivMcp: {
        enabled: true,
        serverLabel: "arxiv-search",
        serverUrl: "https://example.test/mcp",
        allowedTools: ["search", "fetch_pdf"],
        requireApproval: "always",
      },
    });
  });

  it("normalizes malformed arxiv MCP values", () => {
    const prefs = memPrefs();
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({
        webSearchMode: "bad",
        arxivMcp: {
          enabled: true,
          serverLabel: " arxiv search!* ",
          serverUrl: 12,
          allowedTools: ["search", "search", "", "read"],
          requireApproval: "bad",
        },
      }),
    );
    expect(loadToolSettings(prefs)).toEqual({
      webSearchMode: "disabled",
      mcpServers: [],
      githubToken: "",
      annotationColorGuide: DEFAULT_TOOL_SETTINGS.annotationColorGuide,
      textAnnotationFontSize: DEFAULT_TOOL_SETTINGS.textAnnotationFontSize,
      chatgptBridge: DEFAULT_TOOL_SETTINGS.chatgptBridge,
      arxivMcp: {
        enabled: true,
        serverLabel: "arxiv-search",
        serverUrl: "",
        allowedTools: ["search", "read"],
        requireApproval: "never",
      },
    });
  });

  it("clamps textAnnotationFontSize to the 8–48 range and rounds non-integers", () => {
    const prefs = memPrefs();
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({ textAnnotationFontSize: 99 }),
    );
    expect(loadToolSettings(prefs).textAnnotationFontSize).toBe(48);
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({ textAnnotationFontSize: 4 }),
    );
    expect(loadToolSettings(prefs).textAnnotationFontSize).toBe(8);
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({ textAnnotationFontSize: 16.7 }),
    );
    expect(loadToolSettings(prefs).textAnnotationFontSize).toBe(17);
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({ textAnnotationFontSize: "oops" }),
    );
    expect(loadToolSettings(prefs).textAnnotationFontSize).toBe(
      DEFAULT_TOOL_SETTINGS.textAnnotationFontSize,
    );
  });

  it("round trips generic MCP server settings", () => {
    const prefs = memPrefs();
    saveToolSettings(prefs, {
      webSearchMode: "disabled",
      githubToken: "",
      annotationColorGuide: DEFAULT_TOOL_SETTINGS.annotationColorGuide,
      textAnnotationFontSize: DEFAULT_TOOL_SETTINGS.textAnnotationFontSize,
      mcpServers: [
        {
          id: "papers",
          enabled: true,
          serverLabel: "paper-tools",
          serverUrl: "https://example.test/mcp",
          allowedTools: ["search", "read_pdf"],
          requireApproval: "never",
        },
      ],
      arxivMcp: DEFAULT_TOOL_SETTINGS.arxivMcp,
    });

    expect(loadToolSettings(prefs).mcpServers).toEqual([
      {
        id: "papers",
        enabled: true,
        serverLabel: "paper-tools",
        serverUrl: "https://example.test/mcp",
        allowedTools: ["search", "read_pdf"],
        requireApproval: "never",
      },
    ]);
  });

  it("normalizes configurable PDF annotation color guide", () => {
    const prefs = memPrefs();
    saveToolSettings(prefs, {
      ...DEFAULT_TOOL_SETTINGS,
      annotationColorGuide: "Use #ffd400 for motivation.",
    });

    expect(loadToolSettings(prefs).annotationColorGuide).toBe(
      "Use #ffd400 for motivation.",
    );

    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({ annotationColorGuide: "" }),
    );
    expect(loadToolSettings(prefs).annotationColorGuide).toBe(
      DEFAULT_TOOL_SETTINGS.annotationColorGuide,
    );
  });

  it("normalizes granular ChatGPT bridge permissions and token", () => {
    const prefs = memPrefs();
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({
        chatgptBridge: {
          enabled: true,
          allowPdfAnnotations: true,
          allowNoteWrites: false,
          allowAnalysisWrites: true,
          token: "  bridge_token_abcdefghijklmnopqrstuvwxyz  ",
        },
      }),
    );

    expect(loadToolSettings(prefs).chatgptBridge).toEqual({
      enabled: true,
      allowPdfAnnotations: true,
      allowNoteWrites: false,
      allowAnalysisWrites: true,
      token: "bridge_token_abcdefghijklmnopqrstuvwxyz",
    });

    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({
        chatgptBridge: {
          enabled: "yes",
          allowPdfAnnotations: 1,
          allowNoteWrites: "yes",
          allowAnalysisWrites: null,
          token: "short",
        },
      }),
    );
    expect(loadToolSettings(prefs).chatgptBridge).toEqual(
      DEFAULT_TOOL_SETTINGS.chatgptBridge,
    );
  });

  it("migrates the legacy all-writes flag without losing existing access", () => {
    const prefs = memPrefs();
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({
        chatgptBridge: {
          enabled: true,
          allowWrites: true,
          token: "bridge_token_abcdefghijklmnopqrstuvwxyz",
        },
      }),
    );

    expect(loadToolSettings(prefs).chatgptBridge).toEqual({
      enabled: true,
      allowPdfAnnotations: true,
      allowNoteWrites: true,
      allowAnalysisWrites: true,
      token: "bridge_token_abcdefghijklmnopqrstuvwxyz",
    });
  });

  it("lets explicit granular permissions override the legacy flag", () => {
    const prefs = memPrefs();
    prefs.set(
      "extensions.zotero-ai-sidebar.toolSettings",
      JSON.stringify({
        chatgptBridge: {
          enabled: true,
          allowWrites: true,
          allowPdfAnnotations: false,
          allowNoteWrites: true,
          allowAnalysisWrites: false,
          token: "bridge_token_abcdefghijklmnopqrstuvwxyz",
        },
      }),
    );

    expect(loadToolSettings(prefs).chatgptBridge).toMatchObject({
      allowPdfAnnotations: false,
      allowNoteWrites: true,
      allowAnalysisWrites: false,
    });
  });

  it("initializes the local bridge token once without changing other settings", () => {
    const prefs = memPrefs();
    saveToolSettings(prefs, {
      ...DEFAULT_TOOL_SETTINGS,
      webSearchMode: "cached",
      chatgptBridge: {
        ...DEFAULT_TOOL_SETTINGS.chatgptBridge,
        enabled: true,
      },
    });
    const generate = vi
      .fn()
      .mockReturnValue("bridge_token_abcdefghijklmnopqrstuvwxyz");

    const first = ensureChatGPTBridgeToken(prefs, generate);
    const second = ensureChatGPTBridgeToken(prefs, generate);

    expect(first.chatgptBridge).toEqual({
      enabled: true,
      allowPdfAnnotations: false,
      allowNoteWrites: false,
      allowAnalysisWrites: false,
      token: "bridge_token_abcdefghijklmnopqrstuvwxyz",
    });
    expect(second).toEqual(first);
    expect(second.webSearchMode).toBe("cached");
    expect(generate).toHaveBeenCalledOnce();
  });
});
