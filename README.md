# DuplexLab

Collaborative circuit simulation for engineers and AI agents. Built on CircuitJS, integrated via MCP.

Falstad's CircuitJS, unchanged as a simulator, plus a thin layer that lets an AI agent work
in the *same live circuit* as you. You draw, drag and click as usual. The agent reads the
circuit, edits it, measures it, takes screenshots, highlights parts and leaves short notes on
the canvas. Every agent edit is one Ctrl+Z away.

## What's in here

- `agent/agent.js`: the agent API (`window.agent`), loaded next to CircuitJS.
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
git clone --recursive https://github.com/DuplexLab/duplexlab && cd duplexlab
npm start
```

`npm start` builds CircuitJS from the submodule, assembles `dist/`, serves it on
`http://localhost:8765/` and opens it in your browser. The app has to be served over http,
because ES modules don't load from `file://`.

Then ask Claude something like: *"In the built-in browser, the circuit simulator is open.
Read AGENT.md, look at my circuit and tell me why the output clips."*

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
npm run build        # CircuitJS + agent layer into dist/
npm ci && npm test   # Playwright tests (first time: npx playwright install chromium)
```

## License

CircuitJS1 is © Paul Falstad and Iain Sharp, GPLv2 or later. Our fork adds a small patch
that exposes the app object (`?agent` or `window.CIRCUITJS_AGENT = true`). `agent.js` is GPLv2 or later as well.
