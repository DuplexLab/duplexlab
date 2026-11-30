import { test, expect, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { WebSocket } from "ws";
import http from "node:http";

// The helper end to end: an MCP client spawns it like Claude Code does, a browser opens the page it
// serves, and everything after that goes through MCP tools only.
// Ports 8782-8790 are ours; other test runs on this machine use 8765/8766/8771.
const port = Number(process.env.DUPLEXLAB_HELPER_TEST_PORT ?? 8782);
const url = `http://localhost:${port}/`;

// tests/tank.py: 10 µF ‖ 10 mH ‖ 1 kΩ, capacitor charged to 5 V; f0 = 1/(2π√(LC)) = 503 Hz
const TANK = `<cir f="1" ts="0.000001" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <c x="240 160 240 320" f="0" c="0.00001" iv="5"/>
  <l x="400 160 400 320" f="0" l="0.01"/>
  <r x="560 160 560 320" f="0" r="1000"/>
  <w x="240 160 400 160" f="0"/>
  <w x="400 160 560 160" f="0"/>
  <w x="240 320 400 320" f="0"/>
  <w x="400 320 560 320" f="0"/>
  <g x="400 320 400 352" f="0"/>
  <ln x="560 160 624 160" f="4" te="tank"/>
  <x x="240 96 304 96" f="4" si="20" te="LC tank: 10 µF, 10 mH, f0 ≈ 503 Hz. Press Reset to ring it again"/>
</cir>`;

function spawnHelper(stderr: string[]) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["helper/dist/main.js", "--no-open", "--port", String(port)],
    env: { ...process.env, DUPLEXLAB_CONNECT_WAIT_MS: "1500" } as Record<string, string>,
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d) => stderr.push(String(d)));
  const client = new Client({ name: "duplexlab-test", version: "0" });
  return { client, transport };
}

type Content = { type: string; text?: string; data?: string; mimeType?: string };
async function call(client: Client, name: string, args: Record<string, unknown> = {}, timeout = 60_000) {
  const r = (await client.callTool({ name, arguments: args }, undefined, { timeout })) as { content: Content[]; isError?: boolean };
  return r;
}
async function callJson(client: Client, name: string, args: Record<string, unknown> = {}, timeout?: number) {
  const r = await call(client, name, args, timeout);
  expect(r.isError, r.content[0]?.text).toBeFalsy();
  return JSON.parse(r.content[0].text!);
}

test.describe.configure({ mode: "serial" });

let client: Client, page: Page;
const helperLog: string[] = [];

test.beforeAll(async ({ browser }) => {
  const h = spawnHelper(helperLog);
  client = h.client;
  await client.connect(h.transport);
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
});

test.afterAll(async () => {
  await client?.close();
  await page?.close();
});

test("lists the tools", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ["status", "get_circuit", "set_circuit", "parts", "probe", "record", "highlight", "screenshot",
    "scopes", "scope", "scope_set", "scope_action", "scope_read", "properties", "set_properties", "settings", "set_settings"])
    expect(names).toContain(n);
  const set = tools.find((t) => t.name === "set_circuit")!;
  expect(set.description).toContain("wire *ends*");
  expect(Object.keys((set.inputSchema as any).properties)).toEqual(["xml", "note", "fit"]);
});

test("without a page, a call fails with a clear error naming the URL", async () => {
  const t0 = Date.now();
  const r = await call(client, "status");
  expect(r.isError).toBe(true);
  expect(r.content[0].text).toContain(`Open ${url}`);
  expect(Date.now() - t0).toBeGreaterThanOrEqual(1400);   // it waited for a page first
});

test("the page connects to the helper", async () => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => (window as any).duplexlabBridge?.connected, null, { timeout: 30_000 });
  const status = await callJson(client, "status");
  expect(status.error).toBeNull();
  expect(status.parts).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("LC tank through MCP: set_circuit, record, ringing at 500 Hz", async () => {
  const set = await callJson(client, "set_circuit", { xml: TANK, note: "LC tank", fit: true });
  expect(set).toMatchObject({ ok: true, error: null, parts: 10 });
  await callJson(client, "control", { action: "reset" });
  const rec = await callJson(client, "record", { signals: ["V(tank)"], seconds: 0.02, maxPoints: 5000 }, 150_000);
  const sig = rec.signals["V(tank)"];
  expect(rec.seconds).toBeGreaterThan(0.0199);
  const { t, v } = sig as { t: number[]; v: number[] };
  expect(t.length).toBeGreaterThan(1000);
  // zero crossings, linearly interpolated
  const zc: number[] = [];
  for (let i = 1; i < v.length; i++)
    if ((v[i - 1] < 0) !== (v[i] < 0)) zc.push(t[i - 1] + (t[i] - t[i - 1]) * (-v[i - 1] / (v[i] - v[i - 1])));
  expect(zc.length).toBeGreaterThanOrEqual(15);
  const f = (zc.length - 1) / (2 * (zc[zc.length - 1] - zc[0]));
  console.log(`tank rings at ${f.toFixed(1)} Hz (${zc.length} zero crossings; stats.freq ${sig.stats.freq} Hz)`);
  expect(Math.abs(f - 500) / 500).toBeLessThan(0.02);
  // the 1 kΩ damps it with τ = 2RC = 20 ms: the swing shrinks but is still there
  expect(sig.stats.max).toBeLessThanOrEqual(5.01);
  expect(sig.stats.min).toBeLessThan(-1);
});

test("parts, probe, highlight, get_circuit", async () => {
  const parts = await callJson(client, "parts");
  const types = parts.map((p: any) => p.type);
  expect(types).toEqual(expect.arrayContaining(["Capacitor", "Inductor", "Resistor", "Ground", "LabeledNode"]));
  expect(types).not.toContain("Wire");
  const withWires = await callJson(client, "parts", { wires: true });
  expect(withWires.filter((p: any) => p.type === "Wire")).toHaveLength(4);
  // the tank's top node: capacitor post 0, inductor post 0 and the label share one net
  const net = (type: string) => parts.find((p: any) => p.type === type).posts[0].net;
  expect(net("Inductor")).toBe(net("Capacitor"));
  expect(net("LabeledNode")).toBe(net("Capacitor"));

  const c = await callJson(client, "probe", { target: 0 });
  expect(c).toMatchObject({ id: 0, type: "Capacitor" });
  const tank = await callJson(client, "probe", { target: "tank" });
  expect(typeof tank.v).toBe("number");
  expect(Math.abs(tank.v)).toBeLessThan(5.01);
  const byNet = await callJson(client, "probe", { target: `net ${net("Capacitor")}` });
  expect(byNet).toMatchObject({ net: net("Capacitor") });
  expect(Math.abs(byNet.v)).toBeLessThan(5.01);
  const bad = await call(client, "probe", { target: 99 });
  expect(bad.isError).toBe(true);
  expect(bad.content[0].text).toContain("no part with id 99");

  expect(await callJson(client, "highlight", { ids: [0, 1] })).toEqual([0, 1]);
  const selected = await page.evaluate(() => (window as any).__app.elmList.map((e: any) => e.isSelected()));
  expect(selected.slice(0, 3)).toEqual([true, true, false]);
  await callJson(client, "highlight", { ids: [] });
  expect(await page.evaluate(() => (window as any).__app.elmList.some((e: any) => e.isSelected()))).toBe(false);

  const xml = await call(client, "get_circuit");
  expect(xml.content[0].text).toMatch(/^<cir /);
  expect(xml.content[0].text).toContain('l="0.01"');
  const status = await callJson(client, "status");
  expect(status).toMatchObject({ error: null, parts: 10, unseenChanges: 0 });
});

test("properties, settings and scopes through MCP", async () => {
  const DIVIDER = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="96 304 96 176" f="0" wf="0" maxv="5"/>
  <r x="96 176 256 176" f="0" r="1000"/>
  <r x="256 176 256 304" f="0" r="1000"/>
  <w x="96 304 256 304" f="0"/>
  <g x="256 304 256 336" f="0"/>
  <ln x="256 176 320 176" f="4" te="out"/>
</cir>`;
  expect(await callJson(client, "set_circuit", { xml: DIVIDER, fit: true })).toMatchObject({ ok: true });
  const p0 = await callJson(client, "properties", { target: 0 });
  expect(p0.fields.find((f: any) => f.name === "Waveform").value).toBe("D/C");
  const p1 = await callJson(client, "set_properties", { target: 0, values: { Waveform: "A/C", "Max Voltage": 4, Frequency: "1k" } });
  expect(p1.fields.find((f: any) => f.name === "Frequency (Hz)").value).toBe(1000);
  const bad = await call(client, "set_properties", { target: 1, values: { colour: 3 } });
  expect(bad.isError).toBe(true);
  expect(bad.content[0].text).toContain("no field 'colour'");
  const opts = await callJson(client, "properties", { target: "options" });
  expect(opts.fields[0].name).toBe("Time step size (s)");

  const s = await callJson(client, "set_settings", { values: { timeStep: "2u", showCurrent: false } });
  expect(s).toMatchObject({ timeStep: 2e-6, showCurrent: false });
  expect(await callJson(client, "settings")).toMatchObject({ timeStep: 2e-6, showCurrent: false });

  const sc = await callJson(client, "scope", { label: "out", settings: { frequency: true, timePerDiv: "0.5m" } });
  expect(sc).toMatchObject({ index: 0, title: "out", readouts: { frequency: true } });
  expect(sc.timePerDiv).toBe(0.0005);
  expect((await callJson(client, "scope_set", { index: 0, settings: { rms: true, trigger: { mode: "auto" } } })).trigger.mode).toBe("auto");
  await callJson(client, "record", { signals: ["V(out)"], seconds: 0.02, maxPoints: 0 }, 150_000);
  const r = await callJson(client, "scope_read", { index: 0, maxPoints: 10 });
  expect(r.plots[0].t.length).toBeLessThanOrEqual(10);
  expect(Math.abs(r.plots[0].stats.max - 2)).toBeLessThan(0.02);   // half of the 4 V amplitude
  expect(r.texts.some((t: string) => t.endsWith("Vrms"))).toBe(true);
  expect(await callJson(client, "scopes")).toHaveLength(1);
  expect(await callJson(client, "scope_action", { action: "remove", index: 0 })).toEqual([]);
  await callJson(client, "set_settings", { values: { timeStep: "5u", showCurrent: true } });
  expect(await callJson(client, "set_circuit", { xml: TANK, fit: true })).toMatchObject({ ok: true, parts: 10 });   // for the tests after this one
});

test("screenshot returns a PNG of the canvas", async () => {
  for (const args of [{}, { labels: true, nets: true }]) {
    const r = await call(client, "screenshot", args);
    expect(r.isError).toBeFalsy();
    const img = r.content.find((c) => c.type === "image")!;
    expect(img.mimeType).toBe("image/png");
    const png = Buffer.from(img.data!, "base64");
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(png.subarray(12, 16).toString("latin1")).toBe("IHDR");
    const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
    expect(w).toBeGreaterThan(100);
    expect(h).toBeGreaterThan(100);
    expect(png.length).toBeGreaterThan(5000);   // not a blank canvas
    await test.info().attach(`screenshot${args.labels ? "-labels" : ""}.png`, { body: png, contentType: "image/png" });
  }
  // the overlay was only for that screenshot
  expect(await callJson(client, "status")).toMatchObject({ labelsShown: false, netsShown: false });
});

test("a second helper on the same port relays through the first", async () => {
  const log: string[] = [];
  const h = spawnHelper(log);
  await h.client.connect(h.transport);
  try {
    const status = await callJson(h.client, "status");
    expect(status.parts).toBe(10);
    expect(log.join("")).toContain("relaying");
  } finally {
    await h.client.close();
  }
});

// the page's socket checks Origin, so other websites can't drive the simulator on localhost
test("WebSocket: a foreign Origin is refused, our own is accepted", async () => {
  const tryOpen = (path: string, origin?: string) => new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, origin ? { origin } : {});
    ws.on("open", () => { ws.close(); resolve(101); });
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
    ws.on("error", () => resolve(-1));
  });
  expect(await tryOpen("/bridge", "https://evil.example")).toBe(403);
  expect(await tryOpen("/bridge", `http://localhost:${port + 1}`)).toBe(403);
  expect(await tryOpen("/bridge")).toBe(403);                         // no Origin: not a browser page
  expect(await tryOpen("/relay", "https://evil.example")).toBe(403);  // the relay is for helpers only
  expect(await tryOpen("/nope", `http://localhost:${port}`)).toBe(404);
  expect(await tryOpen("/bridge", `http://localhost:${port}`)).toBe(101);
  // a page of another site whose name resolves to 127.0.0.1 (DNS rebinding) sends its own Host
  const status = (host: string) => new Promise<number>((resolve, reject) =>
    http.get({ host: "127.0.0.1", port, path: "/", headers: { host } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on("error", reject));
  expect(await status(`evil.example:${port}`)).toBe(403);
  expect(await status(`localhost:${port}`)).toBe(200);
  // and the helper still answers through the real page
  expect((await callJson(client, "status")).parts).toBe(10);
});

// when the helper serving the page exits (Claude Code closed it), a relaying one takes the port over
// and the page reconnects to it by itself
test("a relaying helper takes over when the owner exits", async () => {
  const log: string[] = [];
  const h = spawnHelper(log);
  await h.client.connect(h.transport);
  expect((await callJson(h.client, "status")).parts).toBe(10);   // relayed
  await client.close();
  client = h.client;   // afterAll closes this one
  await expect.poll(() => log.join(""), { timeout: 10_000 }).toContain("taking over");
  await page.waitForFunction(() => (window as any).duplexlabBridge?.connected, null, { timeout: 15_000 });
  const status = await callJson(client, "status");
  expect(status.parts).toBe(10);
  expect(log.join("")).toContain("page connected");
});
