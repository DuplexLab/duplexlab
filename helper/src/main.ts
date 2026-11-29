#!/usr/bin/env node
// duplexlab: serves the simulator page, bridges to it over a WebSocket and offers MCP tools over
// stdio that forward to window.agent in the page.
//   duplexlab [--port 8765] [--no-open] [--no-mcp]
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Link, VERSION } from "./web.js";
import { createMcpServer } from "./mcp.js";
import { log } from "./log.js";

const USAGE = `duplexlab ${VERSION}: collaborative circuit simulation (CircuitJS) for you and an AI agent

  duplexlab [--port 8765] [--no-open] [--no-mcp]

Serves the simulator on http://localhost:<port>/ and opens it in your browser. On stdio it is an
MCP server (for Claude Code, Claude Desktop and other MCP clients); its tools work on the open page.
If another duplexlab already serves the port, this one relays its tool calls through it.

  --port <n>   port on 127.0.0.1 (default 8765, or $DUPLEXLAB_PORT)
  --no-open    don't open the browser
  --no-mcp     only serve the page (default when stdin is a terminal)
`;

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
if (flag("--help") || flag("-h")) { process.stderr.write(USAGE); process.exit(0); }
if (flag("--version")) { process.stderr.write(VERSION + "\n"); process.exit(0); }

const port = Number(opt("--port") ?? process.env.DUPLEXLAB_PORT ?? 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) { log(`bad port: ${opt("--port")}`); process.exit(2); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dist");
if (!fs.existsSync(path.join(root, "index.html"))) { log(`no built app in ${root}: run \`npm run build\` first`); process.exit(1); }

// with a terminal on stdin nobody speaks MCP to us: just serve the page
const mcp = !flag("--no-mcp") && !process.stdin.isTTY;

const link = new Link({ port, root });
try {
  await link.start();
} catch (e: any) {
  log(e.message);
  process.exit(1);
}
if (link.role === "owner") log(`DuplexLab at ${link.url}`);

if (mcp) {
  const server = createMcpServer(link);
  await server.connect(new StdioServerTransport());
  // the MCP client closing stdin means it is done with us
  process.stdin.on("end", () => shutdown());
  process.stdin.on("close", () => shutdown());
}

if (!flag("--no-open")) openBrowserUnlessConnected();

process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await Promise.race([link.close(), new Promise((r) => setTimeout(r, 1000))]);
  process.exit(0);
}

// a page left open from an earlier run reconnects within a few seconds; open a new one only if none does
async function openBrowserUnlessConnected() {
  const deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    const pages = link.role === "owner" ? link.pageCount : await link.ownerPages().catch(() => 0);
    if (pages > 0) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  log(`opening ${link.url} in the browser`);
  const [cmd, args] = process.platform === "darwin" ? ["open", [link.url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", link.url]] : ["xdg-open", [link.url]];
  spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => log(`could not open a browser: open ${link.url} yourself`)).unref();
}
