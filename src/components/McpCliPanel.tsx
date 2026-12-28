import React, { useState } from "react";
import { Check, Copy, Terminal } from "lucide-react";

const MCP_CONFIG_JSON = `{
  "mcpServers": {
    "zentra": {
      "command": "node",
      "args": ["<path-to-zentra>/server/zentra-mcp.mjs"]
    }
  }
}`;

const CLI_SNIPPET = `curl.exe http://127.0.0.1:49322/api/stats`;

const MCP_TOOLS = [
  { name: "zentra_status", desc: "Engine status, disk space, active count" },
  { name: "zentra_list", desc: "List downloads (filter by status or category)" },
  { name: "zentra_probe", desc: "Inspect a URL for size, type, or photo preview" },
  { name: "zentra_add", desc: "Start a validated HTTP/HTTPS download" },
  { name: "zentra_pause", desc: "Pause an active download by ID" },
  { name: "zentra_resume", desc: "Resume a paused or queued download" },
  { name: "zentra_stats", desc: "Read persistent download stats & history" },
];

export const McpCliPanel: React.FC = () => {
  const [copied, setCopied] = useState<"mcp" | "cli" | null>(null);

  const copy = async (kind: "mcp" | "cli", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      // Clipboard blocked in some contexts
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-lg font-medium text-ink">MCP & CLI</h2>
        <p className="mt-1 text-xs text-ink-3">
          Connect AI assistants (Antigravity, Claude Desktop, Cursor) to Zentra using the built-in zero-dependency MCP server.
        </p>
      </div>

      {/* Live local endpoints */}
      <div className="divide-y divide-line rounded-xl border border-line bg-card text-[13px]">
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <div className="text-ink-2">Local engine API</div>
            <div className="text-[11px] text-ink-3">Private loopback on your PC only</div>
          </div>
          <span className="font-mono text-xs text-accent-ink">Port 49322</span>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-ink-2">MCP server script</span>
          <span className="break-all text-right font-mono text-xs text-ink">
            server/zentra-mcp.mjs
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 px-4 py-3">
          <span className="text-ink-2">Transport</span>
          <span className="font-mono text-xs text-ink-2">stdio (JSON-RPC 2.0)</span>
        </div>
      </div>

      {/* MCP config JSON */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-ink-2">MCP client config</span>
          <button
            type="button"
            onClick={() => copy("mcp", MCP_CONFIG_JSON)}
            className="flex items-center gap-1.5 rounded-lg border border-line-strong bg-card px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            {copied === "mcp" ? (
              <>
                <Check className="h-3 w-3 text-accent" strokeWidth={2} />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" strokeWidth={1.75} />
                Copy JSON
              </>
            )}
          </button>
        </div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-sidebar p-3.5 font-mono text-[11px] leading-relaxed text-ink">
          {MCP_CONFIG_JSON}
        </pre>
      </div>

      {/* Quick CLI check */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
            <Terminal className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
            Quick CLI check
          </span>
          <button
            type="button"
            onClick={() => copy("cli", CLI_SNIPPET)}
            className="flex items-center gap-1.5 rounded-lg border border-line-strong bg-card px-2.5 py-1 text-[11px] font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            {copied === "cli" ? (
              <>
                <Check className="h-3 w-3 text-accent" strokeWidth={2} />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" strokeWidth={1.75} />
                Copy
              </>
            )}
          </button>
        </div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-sidebar px-3.5 py-2.5 font-mono text-[11px] text-ink">
          {CLI_SNIPPET}
        </pre>
      </div>

      {/* Tools list */}
      <div className="space-y-2">
        <div className="text-xs font-medium text-ink-2">Available MCP tools</div>
        <div className="divide-y divide-line rounded-xl border border-line bg-card">
          {MCP_TOOLS.map((t) => (
            <div key={t.name} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
              <span className="font-mono font-medium text-accent-ink">{t.name}</span>
              <span className="text-ink-3">{t.desc}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
