#!/usr/bin/env node
// Regenerates reference/part-tags.json: loads every example circuit bundled with CircuitJS
// into the built page (dist/) and records, for each XML tag and element class, one example
// line, the first file it appears in and how often it occurs.
//   npm run build && npm run tags
//   node scripts/tags.mjs [--port 8767] [--out reference/part-tags.json]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const port = Number(arg("--port") ?? process.env.DUPLEXLAB_TAGS_PORT ?? 8767);
const outFile = path.resolve(root, arg("--out") ?? "reference/part-tags.json");
const circuits = path.join(root, "dist", "circuitjs", "circuits");
if (!fs.existsSync(circuits)) { console.error("dist/ is missing: run `npm run build` first"); process.exit(1); }
const files = fs.readdirSync(circuits).filter((f) => fs.statSync(path.join(circuits, f)).isFile()).sort();

// serve dist/ with the same server the tests use
const server = spawn(process.execPath, [path.join(root, "scripts", "serve.mjs"), "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve, reject) => {
  server.stdout.on("data", (d) => { if (String(d).includes("DuplexLab at")) resolve(); });
  server.on("exit", (code) => reject(new Error(`serve.mjs exited with ${code}`)));
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.goto(`http://localhost:${port}/index.html?startCircuit=lrc.txt`);
  await page.waitForFunction(() => window.agent && window.__app, null, { timeout: 30_000 });
  await page.evaluate(() => window.agent.ready);
  const res = await page.evaluate(async (files) => {
    const app = window.__app, out = {};
    const ser = new XMLSerializer();
    for (const f of files) {
      let t;
      try { t = await (await fetch("circuitjs/circuits/" + f)).text(); } catch (e) { continue; }
      try { await app.loader.readCircuit(t, 0); } catch (e) { continue; }
      // one line per element, the way the XML dump writes it (model definitions, scopes and
      // sliders in the dump are not elements, so the element's own dump is used, not the dump's lines)
      const doc = document.implementation.createDocument(null, "cir", null);
      const partTags = new Set();
      const add = (key, line) => { if (!out[key]) out[key] = { line, file: f, n: 0 }; out[key].n++; };
      for (const ce of app.elmList) {
        const tag = ce.getXmlDumpType();
        const elem = doc.createElement(tag);
        ce.dumpXml(doc, elem);
        partTags.add(tag);
        add(tag + "|" + ce.getClassName(), ser.serializeToString(elem));
      }
      // the other top-level tags (model and subcircuit definitions, scopes, sliders, hints):
      // keyed "tag|-", with just the opening tag as the example
      const dump = new DOMParser().parseFromString(app.dumpCircuit(true), "text/xml").documentElement;
      for (const el of dump.children)
        if (!partTags.has(el.tagName)) add(el.tagName + "|-", ser.serializeToString(el).match(/^<[^>]*>/)[0]);
    }
    return out;
  }, files);
  fs.writeFileSync(outFile, JSON.stringify(res, null, 1));
  console.log(`${Object.keys(res).length} tag|class pairs from ${files.length} circuits -> ${path.relative(process.cwd(), outFile)}`);
} finally {
  await browser.close();
  server.kill();
}
