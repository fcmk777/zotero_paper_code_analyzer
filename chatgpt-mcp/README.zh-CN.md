# ChatGPT 网页版 × Zotero AI Sidebar

这个本机 MCP 适配器让 ChatGPT 网页版读取当前 Zotero 文献、PDF、选区、已有标注和代码分析上下文，也可以在你明确开启对应权限后写入 PDF 标注、Zotero 笔记、分析报告或本地仓库工作区。

模型回答由 ChatGPT 网页版生成。适配器不会调用 OpenAI、Anthropic 或其他模型 API，也不需要读取你的 ChatGPT Cookie。

## 安全边界

- Zotero 桥接默认关闭；PDF 标注、Zotero 笔记、分析/仓库三类写入权限分别控制，默认关闭。
- 首次连接必须在 Zotero 弹窗中确认配对。
- 配对后每个本机请求都要携带随机令牌。
- 令牌失效或对应写入权限关闭后，即使客户端缓存了旧工具列表，Zotero 仍会拒绝写入；未分类的新写工具默认拒绝。
- HTTP MCP 服务只监听 loopback；不要用普通公网隧道直接暴露它。

## 1. 启用 Zotero 桥接

打开 Zotero AI Sidebar 设置，在“联网与 MCP → ChatGPT 网页版（本机桥接）”中：

1. 勾选“启用本机桥接”。
2. 保持三类写入权限关闭，先完成只读验证；需要时再分别开启“PDF 标注”“Zotero 笔记”或“分析报告和仓库”。旧版开启过总写入开关的设置会迁移为三类全部开启。
3. 点击“保存联网/MCP配置”。

## 2. 本机验证

双击仓库根目录的 `start-chatgpt-mcp-http.cmd`。服务地址为：

```text
http://127.0.0.1:37819/mcp
```

首次列出工具时 Zotero 会弹出配对确认。可以用官方推荐的 MCP Inspector 检查：

```powershell
npx @modelcontextprotocol/inspector@latest
```

在 Inspector 中选择 Streamable HTTP，并填写上面的 `/mcp` 地址。

## 3. 连接 ChatGPT 网页版

本机服务不能由 ChatGPT 云端直接访问。推荐使用 OpenAI Secure MCP Tunnel，它只建立出站连接，不开放本机入站端口。官方要求准备 `tunnel_id` 和 `tunnel-client` 的 runtime API key；该 key 只用于隧道控制平面，不会让本插件调用模型 API，也不会把回答改成 API 计费。

HTTP 模式示例：

```powershell
$env:CONTROL_PLANE_API_KEY="你的 tunnel runtime key"
tunnel-client init --sample sample_mcp_stdio_local --profile zotero-local --tunnel-id "你的 tunnel_id" --mcp-server-url "http://127.0.0.1:37819/mcp"
tunnel-client doctor --profile zotero-local --explain
tunnel-client run --profile zotero-local
```

也可以让 tunnel-client 直接启动 stdio MCP 进程，此时不需要先运行 CMD：

```powershell
tunnel-client init --sample sample_mcp_stdio_local --profile zotero-stdio --tunnel-id "你的 tunnel_id" --mcp-command "node C:\path\to\zotero_paper_code_analyzer\chatgpt-mcp\src\cli.mjs --transport stdio"
```

随后在 ChatGPT：

1. `Settings → Security and login → Developer mode`。
2. 打开 ChatGPT Plugins，点击加号。
3. Connection 选择 Tunnel，并选择或填写对应 `tunnel_id`。
4. 新建对话，从工具菜单启用 Zotero 连接。

开发者模式及 Tunnel 权限是否可用取决于账号和工作区策略。参见 [OpenAI 的 ChatGPT 插件连接说明](https://developers.openai.com/plugins/deploy/connect-chatgpt) 和 [Secure MCP Tunnel 文档](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)。

## 4. 建议验证提示词

```text
读取我当前在 Zotero 中选中的论文，只根据论文元数据告诉我标题、作者和摘要。
```

```text
搜索当前 PDF 中与 ablation study 有关的段落，并给出证据范围；不要写入任何标注。
```

只读流程验证无误后，再按需打开 Zotero 设置中的对应写入权限，并测试：

```text
把我明确指定的这一句高亮到当前 PDF；执行写入前先向我确认。
```

## 故障排查

- `Cannot reach Zotero`：确认 Zotero 正在运行、插件已启用。
- Zotero 没弹出配对：确认桥接开关已保存，然后重新启动 MCP 服务。
- `Pairing was denied`：重新启动 MCP 服务，并在 Zotero 弹窗中允许。
- 工具列表里没有某类写入工具：这是默认安全行为；只有 Zotero 中对应类别的写入权限开启后才会公开。
- Tunnel 在 ChatGPT 中不可见：检查目标 ChatGPT workspace、Platform organization 和 Tunnels Read/Use 权限是否匹配。
