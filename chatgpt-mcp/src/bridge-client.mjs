export const DEFAULT_ZOTERO_BRIDGE_ENDPOINT =
  "http://127.0.0.1:23119/zotero-ai-sidebar/mcp-bridge/v1";

export class BridgeConnectionError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "BridgeConnectionError";
  }
}

export class ZoteroBridgeClient {
  #endpoint;
  #fetch;
  #token;
  #pairing = null;

  constructor({
    endpoint = DEFAULT_ZOTERO_BRIDGE_ENDPOINT,
    token = "",
    fetch = globalThis.fetch,
  } = {}) {
    this.#endpoint = validateLocalEndpoint(endpoint);
    if (typeof fetch !== "function") {
      throw new TypeError("A Fetch API implementation is required.");
    }
    this.#fetch = fetch;
    this.#token = typeof token === "string" ? token.trim() : "";
  }

  async listTools() {
    const body = await this.#authenticatedRequest({ action: "tools/list" });
    return Array.isArray(body.tools) ? body.tools : [];
  }

  async callTool(name, args = {}) {
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("A non-empty Zotero tool name is required.");
    }
    const body = await this.#authenticatedRequest({
      action: "tools/call",
      name: name.trim(),
      arguments: args ?? {},
    });
    if (!body.result || typeof body.result !== "object") {
      throw new BridgeConnectionError(
        "Zotero returned an invalid tool result. Restart Zotero and try again.",
      );
    }
    return body.result;
  }

  async #authenticatedRequest(payload) {
    await this.#ensurePaired();
    let response = await this.#post(payload, this.#token);
    if (response.status === 401) {
      this.#token = "";
      await this.#ensurePaired();
      response = await this.#post(payload, this.#token);
    }
    return successfulBody(response);
  }

  async #ensurePaired() {
    if (this.#token) return;
    if (!this.#pairing) {
      this.#pairing = this.#pair().finally(() => {
        this.#pairing = null;
      });
    }
    await this.#pairing;
  }

  async #pair() {
    const response = await this.#post({
      action: "pair",
      client: {
        name: "zotero-ai-sidebar-chatgpt-mcp",
        version: "0.1.0",
      },
    });
    const body = successfulBody(response);
    if (typeof body.token !== "string" || body.token.length < 20) {
      throw new BridgeConnectionError(
        "Zotero approved pairing but did not return a valid local token.",
      );
    }
    this.#token = body.token;
  }

  async #post(payload, token = "") {
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    let response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new BridgeConnectionError(
        "Cannot reach Zotero. Confirm Zotero is running and the AI Sidebar plugin is enabled.",
        { cause: error },
      );
    }

    let body;
    try {
      body = await response.json();
    } catch (error) {
      throw new BridgeConnectionError(
        `Zotero bridge returned non-JSON data (HTTP ${response.status}).`,
        { cause: error },
      );
    }
    return { status: response.status, ok: response.ok, body };
  }
}

function successfulBody(response) {
  if (
    !response.ok ||
    !response.body ||
    typeof response.body !== "object" ||
    response.body.ok !== true
  ) {
    const detail =
      response.body && typeof response.body.error === "string"
        ? response.body.error
        : `HTTP ${response.status}`;
    throw new BridgeConnectionError(`Zotero bridge request failed: ${detail}`);
  }
  return response.body;
}

function validateLocalEndpoint(value) {
  const url = new URL(value);
  const allowedHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);
  if (url.protocol !== "http:" || !allowedHosts.has(url.hostname)) {
    throw new TypeError(
      "The Zotero bridge endpoint must use local HTTP on 127.0.0.1, localhost, or ::1.",
    );
  }
  return url.toString();
}
