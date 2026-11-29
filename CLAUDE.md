# DuplexLab

Collaborative circuit simulation for engineers and AI agents. Built on CircuitJS, integrated via MCP.

A human and an agent work on the same live CircuitJS circuit: the human draws, drags and clicks;
the agent reads, edits, measures, highlights and explains through an API on the page. `DESIGN.md`
holds the goals, decisions, lessons learned and roadmap: read it before changing direction, and
update it when a decision changes.

## Repos

- `DuplexLab/duplexlab` (this repo): the distributable product. Helper program, agent API,
  MCP server, MCU adapters, docs, tests. CircuitJS comes in as a git submodule.
- `DuplexLab/circuitjs1`: our fork of `pfalstad/circuitjs1` (TypeScript port, Vite build). Only
  changes to CircuitJS itself live there, on two branches:
  - `patches`: changes of general use, each offered upstream as a separate pull request
    (app-exposure flag, designators, figure export). Keep them small, upstream-styled, one
    topic per commit.
  - `duplexlab`: `patches` plus everything we need that upstream won't want. The submodule
    in this repo pins a commit on this branch.

Never put DuplexLab code into the fork, and never edit CircuitJS inside this repo's submodule
checkout without committing it in the fork.

## Layout

```
circuitjs/        submodule → DuplexLab/circuitjs1 (duplexlab branch)
agent/            the in-page agent API (window.agent), loaded next to CircuitJS
scripts/          build.mjs (assembles dist/), serve.mjs (static server, until the helper serves)
helper/           local program: serves the page, provides the MCP endpoint, bridges to the page (planned)
tests/            Playwright tests (*.spec.ts) that drive the page through window.agent
examples/         firmware and circuit examples
reference/        generated reference data (e.g. part-tags.json)
dist/             build output (not committed)
DESIGN.md         decisions and roadmap
AGENT.md          the agent's manual: workflow, API, circuit XML, part cheat sheet, gotchas
```

## Conventions

- `window.agent` is the curated, documented API. `window.__app` is CircuitJS internals: use it
  inside `agent/` to implement things, never make agents depend on it. Promote anything agents
  need into `window.agent` and document it in `AGENT.md` in the same change.
- Agent edits go through CircuitJS's own undo path
  (`undoManager.pushUndo()` + `loader.readCircuit(text, RC_NO_CENTER | RC_KEEP_MODELS)`),
  so the user can undo them.
- Overlays and anything drawn over the canvas stay inside `app.circuitArea`; scopes sit below
  it. No hard-coded pixel sizes.
- The UI locale follows the browser (the main user runs German). Don't assume English menu
  labels; address menu commands by their internal ids.
- Every behavior change gets a Playwright test that measures it (numbers, not just "no error").
- Licenses: CircuitJS is GPLv2 (or later); our code is GPLv2-or-later too. Check any borrowed
  code's license first (e.g. Velxio is AGPLv3/commercial: ideas yes, code no).

## Hard-won facts

- Circuits dump as XML (`<r x="x1 y1 x2 y2" r="1000"/>`); classic Falstad text still imports.
  `dumpCircuit(false)` omits simulation state.
- Posts connect only at wire *ends*, never mid-wire. Net numbers and transistor info text
  ("cutoff" / "fwd active") expose wiring mistakes.
- Part IDs are currently positions in `elmList` and shift on delete; model and subcircuit
  definitions appear in the XML but aren't parts. Permanent IDs and designators are planned.
- Text parts resize on first draw: take any "seen" snapshot after one frame.
- `iframe.html` must exist (it can be an empty page); the sidebar loads it.

## Commands

```
npm start                     # fresh clone: init submodule, build CircuitJS + dist/, serve on :8765, open browser
npm run build                 # build into dist/ (node scripts/build.mjs --no-cjs: reassemble only)
npm run serve                 # serve dist/ without rebuilding
npm ci && npx playwright install chromium   # once, for the tests
npm test                      # Playwright tests against dist/ (serves on :8766; DUPLEXLAB_TEST_PORT to change)
npx playwright test tank      # one spec file; tests/README.md lists what each spec checks
npm run tags                  # regenerate reference/part-tags.json from the bundled example circuits
```

After changing `agent/agent.js`, run `npm run build` (or `node scripts/build.mjs --no-cjs`)
before testing: the tests run against `dist/`.

To move the submodule to a new fork commit: commit and push in `DuplexLab/circuitjs1`
(`duplexlab` branch), then `git -C circuitjs pull && git add circuitjs`.
CI (`.github/workflows/ci.yml`) builds and runs the tests on every push.
