"use client";
import { useState } from "react";
import { api } from "./api";

export function ConnectDialog() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const url = `${location.origin}/mcp`;
  const config = JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token || "YOUR_TOKEN"}` } } } }, null, 2);

  return (
    <>
      <p>Order from Cursor, Claude Desktop or any other assistant that speaks MCP. It uses your diet, allergies and address.</p>
      <p>Server address: <code>{url}</code></p>
      {!token && <button className="primary" onClick={() => api<{ token: string }>("/api/tokens", "POST").then((r) => setToken(r.token), (e) => setError(e.message))}>Create my token</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {token && (
        <>
          <p>Add this to <code>~/.cursor/mcp.json</code>. Copy it now, because the token is shown only once. It works for 90 days and can place orders as you, so keep it private.</p>
          <pre>{config}</pre>
          <button className="primary" onClick={() => navigator.clipboard.writeText(config).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</button>
        </>
      )}
    </>
  );
}
