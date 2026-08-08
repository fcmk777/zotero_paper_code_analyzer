import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("ChatGPT MCP source integration", () => {
  it("registers and unregisters the bridge with the Zotero lifecycle", () => {
    const hooks = readFileSync(resolve("src/hooks.ts"), "utf8");
    const startup = functionBody(hooks, "async function onStartup");
    const shutdown = functionBody(hooks, "function onShutdown");

    expect(startup).toContain("ensureChatGPTBridgeToken");
    expect(startup).toContain("registerChatGPTMcpBridgeEndpoint");
    expect(shutdown).toContain("unregisterChatGPTMcpBridgeEndpoint");
  });

  it("builds external tool sessions from the live Zotero reader state", () => {
    const sidebar = readFileSync(resolve("src/modules/sidebar.ts"), "utf8");
    const factory = functionBody(
      sidebar,
      "export function createChatGPTBridgeToolSession",
    );

    expect(factory).toContain("getSelectedItemID");
    expect(factory).toContain("createZoteroAgentToolSession");
    expect(factory).toContain("getStoredSelectionAnnotation");
    expect(factory).toContain("getReaderForCurrentSelection");
    expect(factory).toContain("appendAssistantContentToItemNote");
  });

  it("exposes enablement and granular write controls in preferences", () => {
    const preferences = readFileSync(
      resolve("addon/content/preferences.xhtml"),
      "utf8",
    );
    const hooks = readFileSync(resolve("src/hooks.ts"), "utf8");
    const render = functionBody(hooks, "function renderToolSettings");
    const read = functionBody(hooks, "function readToolSettingsControls");

    expect(preferences).toContain('id="zai-chatgpt-bridge-enabled"');
    expect(preferences).toContain(
      'id="zai-chatgpt-bridge-allow-pdf-annotations"',
    );
    expect(preferences).toContain('id="zai-chatgpt-bridge-allow-note-writes"');
    expect(preferences).toContain(
      'id="zai-chatgpt-bridge-allow-analysis-writes"',
    );
    expect(preferences).toContain('id="zai-chatgpt-bridge-token"');
    expect(preferences).toContain('id="zai-chatgpt-bridge-regenerate-token"');
    expect(render).toContain("settings.chatgptBridge");
    expect(read).toContain("chatgptBridge:");
  });
});

function functionBody(source: string, marker: string): string {
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`Missing source marker: ${marker}`);
  const next = source.indexOf("\nasync function ", start + marker.length);
  return source.slice(start, next < 0 ? source.length : next);
}
