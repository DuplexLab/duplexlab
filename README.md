# DuplexLab

Collaborative circuit simulation for engineers and AI agents. Built on CircuitJS, integrated via MCP.

Falstad's CircuitJS, unchanged as a simulator, plus a thin layer that lets an AI agent work
in the *same live circuit* as you. You draw, drag and click as usual. The agent reads the
circuit, edits it, measures it, takes screenshots, highlights parts and leaves short notes on
the canvas. Every agent edit is one Ctrl+Z away.

## What's in here

- `agent/agent.js`: the agent API (`window.agent`), loaded next to CircuitJS.
- `agent/bridge.js`: connects the page to the helper, which forwards MCP tool calls to `window.agent`.
- `helper/`: the `duplexlab` program (TypeScript, compiled to `helper/dist/`): serves the app,
  bridges to the page and is an MCP server for Claude Code, Claude Desktop and other MCP clients.
- `circuitjs/`: CircuitJS, as a submodule pointing at our fork
  ([DuplexLab/circuitjs1](https://github.com/DuplexLab/circuitjs1), branch `duplexlab`).
- `scripts/build.mjs`: builds CircuitJS and assembles `dist/`, the ready-to-serve app.
  `index.html` (same as `agent.html`) is CircuitJS with the agent layer, and `circuitjs.html`
  is plain CircuitJS.
- `AGENT.md`: instructions for the agent: the workflow, the API, the circuit XML format,
  a cheat sheet of common parts and gotchas. Give it to the agent (paste it, or put it in a
  skill or CLAUDE.md).
- `DESIGN.md`: goals, decisions, lessons learned, roadmap and landscape.
- `CLAUDE.md`: context for Claude Code sessions (repos, layout, conventions, hard-won facts).
- `tests/`: Playwright tests that drive the page through `window.agent`.
- `examples/avr/`: a bare-metal ATmega328P LED chaser (C source and the 308-byte hex) for firmware-in-the-loop experiments.
- `reference/part-tags.json`: every XML part tag found in CircuitJS's bundled example circuits, with an example line each (regenerate with `npm run tags`).

## Running it

You need Node 22 or later and git.

```
git clone --recursive https://github.com/DuplexLab/duplexlab && cd duplexlab && npm start
```

`npm start` builds CircuitJS from the submodule, assembles `dist/`, compiles the helper and
runs it: it serves the app on `http://localhost:8765/` and opens it in your browser. The app
has to be served over http, because ES modules don't load from `file://`.

## Using it with Claude

The helper (`helper/dist/main.js`, command `duplexlab`) is an MCP server over stdio. Your agent
app starts it; it serves the simulator, opens it in your browser and gives the agent tools that
work on that page: `status`, `get_circuit`, `set_circuit`, `parts`, `probe`, `record`,
`highlight`, `screenshot` and a few more (see "MCP tools" in `AGENT.md`). Build once with
`npm run build` (or `npm start`), then register it with an absolute path.

**Claude Code:** in this repo, nothing to do: `.mcp.json` registers the helper for sessions
started here (Claude Code asks once to approve it). To use it from anywhere:

```
claude mcp add --scope user duplexlab -- node /absolute/path/to/duplexlab/helper/dist/main.js
```

**Claude Desktop:** Settings → Developer → Edit Config, then in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "duplexlab": {
      "command": "node",
      "args": ["/absolute/path/to/duplexlab/helper/dist/main.js"]
    }
  }
}
```

If Claude Desktop can't find `node`, use its absolute path (`which node`) as `command`.
Restart the app, then ask something like: *"Build an LC tank with 10 µF and 10 mH in the
DuplexLab simulator and measure its resonance frequency."*

Good to know:

- **One page, one port.** The helper listens on `127.0.0.1:8765` (`--port` to change). If a
  helper already runs there (you ran `npm start`, and Claude Code starts another one), the
  second one relays its calls through the first, so there's still one page. When the first one
  exits, the other takes the port over and the open page reconnects by itself.
- **Several tabs:** the most recently opened tab gets the agent's calls. Close the others, or
  reload the one you want.
- **Keep the tab visible** while the agent records: browsers slow down background tabs.
- Options: `--no-open` (don't open the browser), `--no-mcp` (just serve the page; the default
  when you run it in a terminal).
- Only pages served by the helper itself can connect to it (it checks the WebSocket's Origin),
  so other websites can't drive the simulator.

## How it works

CircuitJS (now TypeScript upstream) already exposes `window.CircuitJS1` for embedding:
export and import the circuit, node voltages, per-element info, and hooks on every timestep.
The one patch makes the app object reachable as `window.__app` when the page sets
`window.CIRCUITJS_AGENT = true`. Upstream already does this for its UI tests with `?uitest`.
`agent.js` builds on both:

- edits go through CircuitJS's own undo path, so they keep the view and models and you can
  undo them
- a watcher notices your edits, so the agent sees "the human changed X" (`changes()`)
- recordings hook the simulation's timestep, so measurements are exact simulated time, not
  sampled from the screen
- an overlay draws part IDs and net numbers, for screenshots the agent can map back to parts

## Building and testing

```
npm run build        # CircuitJS + agent layer into dist/, helper into helper/dist/
npm ci && npm test   # Playwright tests (first time: npx playwright install chromium)
```

## License

CircuitJS1 is © Paul Falstad and Iain Sharp, GPLv2 or later. Our fork adds a small patch
that exposes the app object (`?agent` or `window.CIRCUITJS_AGENT = true`). `agent.js`, `bridge.js` and the helper are GPLv2 or later as well. The helper's
dependencies (the MCP SDK, ws, zod and theirs) are MIT, ISC, BSD or Apache-2.0 licensed.
