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
  changes to CircuitJS itself live there, all on one branch, `duplexlab` (the fork's default
  branch). The submodule in this repo pins a commit on it.
  - One topic per commit, small and upstream-styled, so a commit can be offered upstream as is.
  - **Merge, never rebase:** bring upstream in with `git merge upstream/master`, no force-push.
    Every commit the submodule ever pinned must stay reachable, or older checkouts of this repo
    can't `git submodule update`. Our delta: `git log upstream/master..duplexlab`,
    `git diff upstream/master...duplexlab`.
  - **Upstreaming:** each change worth offering gets an issue in the fork with the label
    `upstream` (the to-do list), holding the commit IDs and the draft PR text. To offer it:
    branch `offer/<topic>` from `upstream/dev-ts` (Paul merges PRs into `dev-ts`, not `master`),
    cherry-pick the commits, push, open the PR against `pfalstad/circuitjs1:dev-ts`, link it in
    the issue; close the issue when upstream merges or declines. Ask the user before opening
    anything upstream. Don't write `#N` in commit messages that go upstream (it would link to
    *their* issue N); use the issue's full URL. In the fork's issues, write upstream references
    as code (`` `pfalstad/circuitjs1#453` ``): a link shows up as "mentioned this" in the
    upstream PR's timeline and stays there even after the link is edited out. Commit messages in
    this repo can't name upstream issues at all (GitHub links them even inside backticks). The
    hook `scripts/hooks/no-upstream-links.mjs` (in `.claude/settings.json`) blocks `gh` writes and
    commits that break this; it doesn't see text typed into github.com in a browser.

Never put DuplexLab code into the fork, and never edit CircuitJS inside this repo's submodule
checkout without committing it in the fork.

## Layout

```
circuitjs/        submodule → DuplexLab/circuitjs1 (duplexlab branch)
agent/            agent.js: the in-page agent API (window.agent); bridge.js: the page's link to the helper
helper/           the `duplexlab` program (TypeScript in src/, tsc → helper/dist/, not committed):
                  serves dist/, WebSocket bridge to the page (/bridge), MCP server over stdio
scripts/          build.mjs (assembles dist/, compiles the helper), serve.mjs (plain static server
                  for the tests; no bridge, no MCP); hooks/: Claude Code hooks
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
- The helper's stdout is the MCP channel: log to stderr only (`helper/src/log.ts`).
- The bridge only runs in pages the helper serves (it injects `window.DUPLEXLAB_BRIDGE`), and
  the helper accepts `/bridge` only with an Origin of its own `http://localhost:<port>`.
- Browsers throttle timers in background tabs, and CircuitJS runs on `setInterval`: in a hidden
  tab the simulation crawls, so `record` has a real-time `timeout`.

## Commands

```
npm start                     # fresh clone: init submodule, npm ci, build everything, run the helper (:8765, opens browser)
npm run build                 # CircuitJS + dist/ + helper/dist/ (node scripts/build.mjs --no-cjs: skip CircuitJS)
node helper/dist/main.js      # the helper alone (--port, --no-open, --no-mcp); MCP on stdio
npm run serve                 # serve dist/ without the helper
npm ci && npx playwright install chromium   # once, for the tests (and after dependency changes)
npm test                      # Playwright tests against dist/ (serves on :8766, DUPLEXLAB_TEST_PORT; the helper test
                              # spawns the helper on :8782, DUPLEXLAB_HELPER_TEST_PORT)
npx playwright test tank      # one spec file; tests/README.md lists what each spec checks
npm run tags                  # regenerate reference/part-tags.json from the bundled example circuits
```

After changing `agent/agent.js`, run `npm run build` (or `node scripts/build.mjs --no-cjs`)
before testing: the tests run against `dist/`.

To move the submodule to a new fork commit: commit and push in `DuplexLab/circuitjs1`
(`duplexlab` branch), then `git -C circuitjs pull && git add circuitjs`.
CI (`.github/workflows/ci.yml`) builds and runs the tests on every push.
