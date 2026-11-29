// The helper's web side: serves the built app (dist/) and accepts the page's WebSocket (/bridge),
// over which agent calls go to window.agent in the page (agent/bridge.js answers them).
//
// One helper owns the port. A second helper started on the same port (say Claude Code launched
// one as an MCP server while the user already ran `npm start`) does not fail: it finds the owner
// and relays its calls through it (/relay), so there is still one page and one URL. When the owner
// exits, a relaying helper takes the port over and the page reconnects to it by itself.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { WebSocketServer, WebSocket } from "ws";
import { log } from "./log.js";

export const VERSION = "0.1.0";
const BRIDGE_PATH = "/bridge", RELAY_PATH = "/relay", IDENTITY_PATH = "/duplexlab/helper.json";
const MAX_MESSAGE = 64 * 1024 * 1024;   // screenshots are a few MB of base64

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".gif": "image/gif",
  ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".eot": "application/vnd.ms-fontobject", ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
};

export class NoPageError extends Error {}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; via: WebSocket };

export interface LinkOptions {
  port: number;
  root: string;               // the built app (dist/)
  connectWaitMs?: number;     // how long a call waits for a page to connect
}

// what the rest of the helper talks to, whichever role this helper has
export class Link extends EventEmitter {
  readonly port: number;
  readonly root: string;
  readonly url: string;
  readonly connectWaitMs: number;
  role: "starting" | "owner" | "relay" = "starting";
  private server: http.Server | null = null;
  private pages: { ws: WebSocket; href: string; since: number }[] = [];   // most recent last: it gets the calls
  private relay: WebSocket | null = null;                                  // when relaying: socket to the owner
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private closing = false;

  constructor(opts: LinkOptions) {
    super();
    this.port = opts.port;
    this.root = opts.root;
    this.url = `http://localhost:${opts.port}/`;
    this.connectWaitMs = opts.connectWaitMs ?? (Number(process.env.DUPLEXLAB_CONNECT_WAIT_MS) || 8000);
  }

  get pageCount() { return this.pages.length; }

  // become the owner of the port, or relay through the helper that owns it
  async start(): Promise<void> {
    for (;;) {
      if (this.closing) return;
      try {
        await this.listen();
        this.role = "owner";
        log(`serving ${this.root} at ${this.url}`);
        this.emit("change");
        return;
      } catch (e: any) {
        if (e.code !== "EADDRINUSE") throw e;
      }
      const who = await identify(this.port);
      if (!who) throw new Error(`port ${this.port} is in use by another program; start with --port <n>`);
      try {
        await this.connectRelay();
        this.role = "relay";
        log(`another DuplexLab helper (pid ${who.pid}) serves ${this.url}; relaying calls through it`);
        this.emit("change");
        return;
      } catch {
        await sleep(200 + Math.random() * 300);   // the owner is going away: try again
      }
    }
  }

  async close() {
    this.closing = true;
    for (const p of this.pages) p.ws.close(1001, "helper exiting");
    this.relay?.close();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  // calls window.agent[method](...args) in the page
  async call(method: string, args: unknown[] = [], timeoutMs = 30000): Promise<unknown> {
    const ready = () => (this.role === "owner" && this.pages.length > 0) || (this.role === "relay" && this.relay?.readyState === WebSocket.OPEN);
    if (!ready()) await this.waitFor(ready, this.connectWaitMs);
    if (!ready()) throw new NoPageError(`No DuplexLab page is connected. Open ${this.url} in a browser (the DuplexLab helper serves it), then try again.`);
    if (this.role === "owner") return this.send(this.pages[this.pages.length - 1].ws, { method, args }, timeoutMs);
    // relayed: the owner does the waiting for a page and the timeout; ours is a little longer
    return this.send(this.relay!, { method, args, timeout: timeoutMs }, timeoutMs + 5000);
  }

  // when relaying: how many pages the owner has
  async ownerPages(): Promise<number> {
    if (this.role === "owner") return this.pages.length;
    const r = (await this.send(this.relay!, { method: "__pages", args: [] }, 3000)) as { pages: number };
    return r.pages;
  }

  private send(ws: WebSocket, msg: object, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`the page did not answer within ${Math.round(timeoutMs / 1000)} s. Is the DuplexLab tab still open? Browsers slow down background tabs.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, via: ws });
      ws.send(JSON.stringify({ id, ...msg }));
    });
  }

  private settle(msg: any) {
    const p = this.pending.get(msg.id);
    if (!p) return;   // timed out already
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message ?? String(msg.error)));
    else p.resolve(msg.result);
  }

  private dropPending(ws: WebSocket, why: string) {
    for (const [id, p] of this.pending) {
      if (p.via !== ws) continue;
      this.pending.delete(id);
      clearTimeout(p.timer);
      p.reject(new Error(why));
    }
  }

  private waitFor(cond: () => boolean, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.off("change", check); resolve(); };
      const check = () => { if (cond()) done(); };
      const t = setTimeout(done, ms);
      this.on("change", check);
    });
  }

  // ---------- owner ----------

  private hosts() { return new Set([`localhost:${this.port}`, `127.0.0.1:${this.port}`]); }
  private origins() { return new Set([`http://localhost:${this.port}`, `http://127.0.0.1:${this.port}`]); }

  private listen(): Promise<void> {
    const server = http.createServer((req, res) => this.serve(req, res));
    const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
    server.on("upgrade", (req, socket, head) => {
      const deny = (code: number, why: string) => {
        log(`refused a WebSocket on ${req.url} (${why})`);
        socket.end(`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      };
      if (!this.hosts().has(req.headers.host ?? "")) return deny(403, `host ${req.headers.host}`);
      const origin = req.headers.origin;
      const p = (req.url ?? "").split("?")[0];
      if (p === BRIDGE_PATH) {
        // browsers always send Origin; only our own page may drive the simulator
        if (!origin || !this.origins().has(origin)) return deny(403, `origin ${origin ?? "(none)"}`);
        wss.handleUpgrade(req, socket, head, (ws) => this.addPage(ws));
      } else if (p === RELAY_PATH) {
        // another helper: a local process, not a browser, so it sends no Origin
        if (origin) return deny(403, `origin ${origin} on the relay`);
        wss.handleUpgrade(req, socket, head, (ws) => this.addRelayClient(ws));
      } else deny(404, "unknown path");
    });
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, "127.0.0.1", () => {
        server.off("error", reject);
        server.on("error", (e) => log(`server error: ${e.message}`));
        this.server = server;
        // ping pages and relays, so a vanished tab gets dropped
        setInterval(() => {
          for (const ws of wss.clients) {
            if ((ws as any).alive === false) { ws.terminate(); continue; }
            (ws as any).alive = false;
            ws.ping();
          }
        }, 15000).unref();
        resolve();
      });
    });
  }

  private addPage(ws: WebSocket) {
    const page = { ws, href: "", since: Date.now() };
    (ws as any).alive = true;
    ws.on("pong", () => ((ws as any).alive = true));
    this.pages.push(page);
    log(`page connected (${this.pages.length} open; the most recent one gets the calls)`);
    this.emit("change");
    ws.on("message", (data) => {
      let msg: any;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.type === "hello") { page.href = String(msg.href ?? ""); return; }
      if (msg?.id != null) this.settle(msg);
    });
    ws.on("close", () => {
      this.pages = this.pages.filter((p) => p !== page);
      this.dropPending(ws, "the page closed or reloaded during the call");
      log(`page disconnected (${this.pages.length} open)`);
      this.emit("change");
    });
    ws.on("error", () => {});
  }

  private addRelayClient(ws: WebSocket) {
    (ws as any).alive = true;
    ws.on("pong", () => ((ws as any).alive = true));
    log("a second helper is relaying through this one");
    ws.on("message", async (data) => {
      let msg: any;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg?.id == null) return;
      let reply: object;
      try {
        const result = msg.method === "__pages" ? { pages: this.pages.length }
          : await this.call(String(msg.method), Array.isArray(msg.args) ? msg.args : [], Number(msg.timeout) || 30000);
        reply = { id: msg.id, result };
      } catch (e: any) {
        reply = { id: msg.id, error: { message: e?.message ?? String(e) } };
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
    });
    ws.on("error", () => {});
  }

  private serve(req: http.IncomingMessage, res: http.ServerResponse) {
    // a page of some other site resolving its name to 127.0.0.1 (DNS rebinding) has a different Host
    if (!this.hosts().has(req.headers.host ?? "")) { res.writeHead(403); return res.end("forbidden host"); }
    let p: string;
    try { p = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname); } catch { res.writeHead(400); return res.end(); }
    if (p === IDENTITY_PATH) {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      return res.end(JSON.stringify({ app: "duplexlab", version: VERSION, pid: process.pid, pages: this.pages.length }));
    }
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(this.root, p);
    if (!file.startsWith(this.root + path.sep)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); return res.end("not found"); }
      const type = types[path.extname(file).toLowerCase()] ?? "application/octet-stream";
      const headers = { "content-type": type, "cache-control": "no-cache" };
      if (type.startsWith("text/html")) {
        // the agent page gets the bridge switched on; pages served elsewhere leave it off
        let html = fs.readFileSync(file, "utf8");
        if (html.includes('src="./bridge.js"'))
          html = html.replace(/<head>/i, `<head>\n  <script>window.DUPLEXLAB_BRIDGE = ${JSON.stringify(BRIDGE_PATH)};</script>`);
        res.writeHead(200, headers);
        return res.end(html);
      }
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
    });
  }

  // ---------- relay ----------

  private connectRelay(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port}${RELAY_PATH}`, { maxPayload: MAX_MESSAGE });
      ws.once("open", () => {
        this.relay = ws;
        ws.on("close", () => {
          this.relay = null;
          this.dropPending(ws, "the DuplexLab helper that serves the page exited during the call");
          this.role = "starting";
          this.emit("change");
          if (this.closing) return;
          log("the helper serving the page exited; taking over");
          this.start().catch((e) => log(`could not take over: ${e.message}`));
        });
        resolve();
      });
      ws.once("error", reject);
      ws.on("message", (data) => {
        let msg: any;
        try { msg = JSON.parse(String(data)); } catch { return; }
        if (msg?.id != null) this.settle(msg);
      });
    });
  }
}

// is a DuplexLab helper listening on this port?
async function identify(port: number): Promise<{ pid: number; pages: number } | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}${IDENTITY_PATH}`, { signal: AbortSignal.timeout(2000) });
    const j: any = await r.json();
    return j?.app === "duplexlab" ? j : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
