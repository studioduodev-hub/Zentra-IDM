#!/usr/bin/env node
// Zentra MCP Server (Model Context Protocol over stdio — zero npm dependencies!)
// Connects AI coding assistants (Antigravity, Claude Desktop, Cursor, etc.)
// to the running local Zentra engine at http://127.0.0.1:49322.
//
// Tools exposed:
//   - zentra_status        Check engine health, disk free space & active count
//   - zentra_list          List downloads (optional status/category filter)
//   - zentra_probe         Auto-detect file size, type, or photo preview for a URL
//   - zentra_add           Start a real validated HTTP/HTTPS download
//   - zentra_pause         Pause a download by ID
//   - zentra_resume        Resume a download by ID
//   - zentra_stats         Read persistent download history & statistics

import readline from "node:readline";

const ENGINE = process.env.ZENTRA_ENGINE_URL || "http://127.0.0.1:49322";
const SERVER_INFO = { name: "zentra-idm", version: "0.3.0" };

const TOOLS = [
  {
    name: "zentra_status",
    description: "Check Zentra download engine status, disk free space, and active transfer count.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "zentra_list",
    description: "List downloads in Zentra, optionally filtered by status or category.",
    inputSchema: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["downloading", "paused", "completed", "queued", "failed", "scheduled"],
        },
        category: {
          type: "string",
          enum: ["applications", "videos", "pictures", "music", "documents", "games", "others"],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zentra_probe",
    description: "Inspect a URL to auto-detect filename, category, MIME type, and file size.",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string", description: "HTTP or HTTPS URL to inspect" } },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "zentra_add",
    description: "Add and start a validated HTTP/HTTPS download in Zentra.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "HTTP or HTTPS download URL" },
        filename: { type: "string", description: "Optional override filename" },
        category: {
          type: "string",
          enum: ["applications", "videos", "pictures", "music", "documents", "games", "others"],
        },
        startPaused: { type: "boolean" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "zentra_pause",
    description: "Pause an active download by its ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "zentra_resume",
    description: "Resume a paused, queued, or failed download by its ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "zentra_stats",
    description: "Read persistent download statistics (today, 7d, 30d, all-time, top sites, categories, recent history). Survives file deletion.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

async function callEngine(path, options = {}) {
  const res = await fetch(`${ENGINE}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(data?.error || `Engine returned HTTP ${res.status}`);
  }
  return data;
}

async function runTool(name, args = {}) {
  switch (name) {
    case "zentra_status": {
      const [platform, disk, downloads] = await Promise.all([
        callEngine("/api/platform"),
        callEngine("/api/disk"),
        callEngine("/api/downloads"),
      ]);
      const active = Array.isArray(downloads)
        ? downloads.filter((d) => d.status === "downloading").length
        : 0;
      return {
        online: true,
        engineUrl: ENGINE,
        defaultDownloadDir: platform.defaultDownloadDir,
        ytdlpAvailable: platform.ytdlpAvailable,
        ffmpegAvailable: platform.ffmpegAvailable,
        diskAvailableBytes: disk?.availableBytes ?? null,
        totalDownloads: Array.isArray(downloads) ? downloads.length : 0,
        activeDownloads: active,
      };
    }
    case "zentra_list": {
      const items = await callEngine("/api/downloads");
      let list = Array.isArray(items) ? items : [];
      if (args.status) list = list.filter((d) => d.status === args.status);
      if (args.category) list = list.filter((d) => d.category === args.category);
      return list.map((d) => ({
        id: d.id,
        filename: d.safeFilename,
        category: d.category,
        status: d.status,
        host: d.host,
        downloadedBytes: d.downloadedBytes,
        totalBytes: d.totalBytes,
        destination: d.destination,
      }));
    }
    case "zentra_probe":
      return await callEngine("/api/probe", {
        method: "POST",
        body: JSON.stringify({ url: String(args.url || "") }),
      });
    case "zentra_add":
      return await callEngine("/api/downloads", {
        method: "POST",
        body: JSON.stringify({
          url: String(args.url || ""),
          filename: args.filename || undefined,
          category: args.category || undefined,
          startPaused: Boolean(args.startPaused),
          smartSort: true,
        }),
      });
    case "zentra_pause":
      await callEngine(`/api/downloads/${encodeURIComponent(String(args.id || ""))}/pause`, {
        method: "POST",
      });
      return { ok: true, id: args.id, action: "paused" };
    case "zentra_resume":
      await callEngine(`/api/downloads/${encodeURIComponent(String(args.id || ""))}/resume`, {
        method: "POST",
      });
      return { ok: true, id: args.id, action: "resumed" };
    case "zentra_stats":
      return await callEngine("/api/stats");
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function writeMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === "notifications/initialized" || method === "initialized") return;

  try {
    if (method === "initialize") {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
    } else if (method === "tools/list") {
      writeMessage({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    } else if (method === "tools/call") {
      const output = await runTool(params?.name, params?.arguments);
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        },
      });
    } else if (method === "ping") {
      writeMessage({ jsonrpc: "2.0", id, result: {} });
    } else if (id !== undefined) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  } catch (err) {
    if (id !== undefined) {
      writeMessage({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: `Zentra MCP error: ${err.message}. Make sure START-ZENTRA.bat is running on ${ENGINE}.`,
            },
          ],
        },
      });
    }
  }
});
