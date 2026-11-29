#!/usr/bin/env node
// Builds CircuitJS from the submodule and assembles dist/: CircuitJS's own build plus
// agent/agent.js, agent/bridge.js and the agent page (index.html, agent.html), then compiles the
// helper (helper/ -> helper/dist). Needs only Node and git: installs what's missing.
//   node scripts/build.mjs           build everything
//   node scripts/build.mjs --no-cjs  reuse circuitjs/ts/dist, only reassemble dist/
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cjs = path.join(root, "circuitjs", "ts");
const out = path.join(root, "dist");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });

if (!process.argv.includes("--no-cjs")) {
  if (!fs.existsSync(path.join(cjs, "package.json"))) {
    console.log("checking out the circuitjs submodule");
    run("git", ["submodule", "update", "--init"], root);
  }
  if (!fs.existsSync(path.join(cjs, "node_modules"))) {
    console.log("installing CircuitJS's build dependencies");
    run(npm, ["ci", "--no-audit", "--no-fund"], cjs);
  }
  run(npm, ["run", "build"], cjs);
}

const cjsDist = path.join(cjs, "dist");
if (!fs.existsSync(path.join(cjsDist, "circuitjs.html")))
  throw new Error(`no CircuitJS build in ${cjsDist}`);

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(cjsDist, out, { recursive: true });
for (const f of ["agent.js", "bridge.js"]) fs.copyFileSync(path.join(root, "agent", f), path.join(out, f));

// the agent page: circuitjs.html without the Dropbox script and the manifest, plus the agent layer
let html = fs.readFileSync(path.join(out, "circuitjs.html"), "utf8");
html = html.replace(/\s*<!-- Include the next line[\s\S]*?-->\s*<script[^>]*dropins\.js[^>]*><\/script>/, "");
html = html.replace('<link rel="manifest" href="/circuit/manifest.json">', "");
html = html.replace("<title>CircuitJS</title>", "<title>DuplexLab</title>");
const inject = '  <script>window.CIRCUITJS_AGENT = true;</script>\n  <script src="./agent.js"></script>\n  <script src="./bridge.js"></script>\n';
if (!html.includes("</head>")) throw new Error("circuitjs.html has no </head>");
html = html.replace("</head>", inject + "</head>");
fs.writeFileSync(path.join(out, "agent.html"), html);
fs.writeFileSync(path.join(out, "index.html"), html);
if (!fs.existsSync(path.join(out, "iframe.html"))) fs.writeFileSync(path.join(out, "iframe.html"), "<!doctype html>\n");

// the helper: TypeScript -> helper/dist (Node won't strip types inside node_modules, so we ship JS)
// install when node_modules/ is missing or older than package-lock.json (e.g. after a pull that
// added dependencies); npm keeps its own copy of the lock in node_modules/.package-lock.json
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
if (mtime(path.join(root, "node_modules", ".package-lock.json")) < mtime(path.join(root, "package-lock.json"))) {
  console.log("installing DuplexLab's dependencies (the helper's)");
  run(npm, ["ci", "--no-audit", "--no-fund"], root);
}
const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
if (!fs.existsSync(tsc)) throw new Error("TypeScript is missing from node_modules: run `npm ci`");
run(process.execPath, [tsc, "-p", path.join(root, "helper")], root);

console.log(`dist/ ready (${path.relative(process.cwd(), out) || "."})`);
