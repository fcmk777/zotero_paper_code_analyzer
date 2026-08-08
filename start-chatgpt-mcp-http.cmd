@echo off
setlocal
cd /d "%~dp0chatgpt-mcp"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 20 or newer is required.
  pause
  exit /b 1
)

if not exist "node_modules\@modelcontextprotocol\sdk\package.json" (
  echo Installing the local MCP runtime...
  call npm ci --omit=dev
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo Starting Zotero AI Sidebar MCP at http://127.0.0.1:37819/mcp
echo Keep Zotero open and approve the pairing prompt on first use.
node src\cli.mjs --transport http --host 127.0.0.1 --port 37819

if errorlevel 1 pause
endlocal
