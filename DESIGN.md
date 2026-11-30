# DuplexLab: design

As of Nov 29, 2026.

## Goal

A circuit simulator that's as easy for a human as Falstad's CircuitJS and as powerful for an agent. Both work on the same live circuit: the human draws, drags and clicks; the agent reads, edits, measures, takes screenshots, highlights and explains. Single user, local, no server. Name: DuplexLab (GitHub org DuplexLab; npm package and command `duplexlab`).

## What exists now

A working first version: CircuitJS plus an agent API, driven by Claude from the desktop app's built-in browser with no Claude Code and no MCP server.

- **CircuitJS, TypeScript version** (upstream since 2026, built with Vite; no GWT any more). A one-line patch exposes the app object as `window.__app` when the page sets `window.CIRCUITJS_AGENT = true`. Upstream already does this for its UI tests with `?uitest`.
- **`agent.js`**: the curated API on `window.agent`:
  - read the circuit as XML, or as a parts list with posts, nets, voltages and currents
  - replace the circuit; one Ctrl+Z undoes it, and unreadable input leaves the circuit alone
  - `changes()`: a diff of what the human edited, plus an activity log
  - `probe()` and `record()`: measurements over simulated time, using CircuitJS's own per-timestep hook, with stats and a `settle` option
  - `highlight()`, `say()` (a note box), `fit()`
  - scopes: list, add (part, labeled node, existing or undocked scope), every setting of the scope's Properties dialog, its right-click menu, and `readScope()`: the trace and the readout texts as drawn
  - part properties through the edit dialog's fields (`properties()` / `setProperties()`: a source's waveform, frequency, amplitude…; also the Other Options dialog), and the simulation and display settings (`settings()` / `setSettings()`: time step, sliders, Options menu)
  - an overlay of part IDs and net numbers, so screenshots map back to parts
- **`AGENT.md`**: the workflow, API, XML format, a cheat sheet of common parts with verified pin order, and gotchas.
- **How it runs today:** the `duplexlab` helper (Decision 7) serves the page and is an MCP server; Claude Code or Claude Desktop starts it and drives the page through MCP tools. Driving the page from the built-in browser's JavaScript tool still works too.

### Verified so far

These are now Playwright tests (`tests/*.spec.ts`, see `tests/README.md`):

- An LC tank (10 µF ‖ 10 mH ‖ 1 kΩ) rings at 503.2 Hz, the formula's value to 0.01 %, with τ = 2RC = 20 ms. (The first version reported 500 Hz: that was `record()`'s own `freq` estimate, which reads about 0.5–0.7 % low on a decaying signal because it uses a fixed threshold with hysteresis. Zero crossings in the test give the exact value.)
- A common-emitter amplifier built purely from the cheat sheet has its collector at 5.53 V and a gain of 246, against gm·RC ≈ 250 from the bias point.
- Shared editing works: the human deletes a part in the GUI and `changes()` reports the exact line; agent edits are undone with one Ctrl+Z.
- The cheat sheet's pin order holds for every row (a PNP has its collector 16 px *down*, unlike the NPN).

## Lessons learned

The biggest one: agent control works from a localhost page in the built-in browser, not from a hosted artifact.

- **Hosted artifact:** the built-in browser needs a claude.ai sign-in, and the app runs in a sandboxed frame the JavaScript tool can't reach.
- **Servers:** `device_bash` runs in a VM on the user's machine, so a server started there isn't the user's localhost. The user starts the server.
- **Circuit format:** CircuitJS dumps circuits as XML now (`<r x="x1 y1 x2 y2" r="1000"/>`); classic text is still accepted. The dump includes simulation state; `dumpCircuit(false)` leaves it out.
- **Gentle reload:** `loader.readCircuit(text, RC_NO_CENTER | RC_KEEP_MODELS)` keeps the view and models. It's what undo uses.
- **IDs** are positions in `elmList` and shift on delete. Model and subcircuit definitions appear in the XML but aren't parts.
- **Posts connect only at wire ends**, not mid-wire. This is the classic agent mistake; net numbers plus the transistor's "cutoff/active" info text catch it immediately.
- **Text parts** resize themselves on first draw, so take a "seen" snapshot only after one frame.
- **Overlays** (the note box, ID labels) must stay inside `app.circuitArea`, since the scopes sit below it. Don't hard-code sizes.
- **Locale** follows the browser (German UI on the user's machine).
- **First real MCP run (Claude Code, LC tank):** correct result (503.2 Hz against 503.3 Hz), but 9 minutes. Two causes: `record()` ran at the speed slider's pace (about 165 steps/s at the default, so 20,000 steps took 2 minutes and the first try hit the timeout), and `stats.freq` read 0.5 % low, so the agent tried to recount crossings itself. Now `record()` runs flat out without moving the slider (it shadows `getIterCount`; dumps still store the human's speed) and `stats.freq` uses interpolated crossings of the mean. That measurement lives in CircuitJS (`FrequencyMeter.ts`, also `CircuitJS1.measureFrequency`) and the scope's frequency readout uses it too, so the agent and the human see the same number; the old readout flickered for ~15 periods after a reset. Tools should give answers the agent can trust as is, and agree with what the human sees.

## How much control the agent has

Effectively full control of the page, at three levels. Promote anything used often to level 1.

| Level | What it is | Reaches | Stability |
| --- | --- | --- | --- |
| 1. Curated API | `window.agent` | read, edit, measure, highlight, notes, overlays | stable, documented in `AGENT.md`; the default |
| 2. App object | `window.__app` | any menu command via `commands.menuPerformed(menu, item)` (45 palette commands plus element context actions); part property dialogs via `getEditInfo(n)` / `setEditValue(n, ei)` (reading and writing in `agent.js`: `setProperties` fills the `EditInfo` as the dialog would, with a stand-in `textf`, since many parts read `ei.textf.value`); undo manager, scope manager, loader, simulation, mouse, menus | internal, can change upstream |
| 3. Mouse, keyboard, screenshots | the browser pane | anything a human can do | slow, imprecise; the fallback |

### Limits

- **Turn-based.** The agent acts only when the user sends a message, so it can't react to edits by itself. That's fine: users send a message when they want the agent. Between turns the agent gets a summary of the user's edits, and teaching goals are checked by the page itself (see Decisions).
- `__app` is not a public API.
- It depends on the desktop app being open and online.

## Roadmap ideas

Next up: the helper is in (stage 1, Decision 7); after that, instruments and firmware in the loop.

### Near term (code session)

- **Repos** under the GitHub org `DuplexLab`: `DuplexLab/circuitjs1`, our CircuitJS fork tracking upstream, holding only changes to CircuitJS itself on one branch, `duplexlab` (Decision 8): patches of general use such as the app-exposure flag, designators and figure export, each offered upstream as a pull request, next to everything we need that upstream won't want, such as hooks for the agent layer; and `DuplexLab/duplexlab`, the distributable product (helper program, agent API, MCP server, MCU adapters, docs, tests) with the fork as a submodule pinned to a commit. Users get the built CircuitJS in the package and never see the submodule. No more patched zips.
- Extend the curated API:
  - toggle switches, set sliders (a switch's position and a pot's value already work through `setProperties`)
  - `menu("File", "Export As Text")`-style commands by name
  - add and remove single parts without a full replace, if the full replace feels heavy
- Agent highlights in orange (the user's selection stays teal) and movable notes that can attach to a part or node with a leader line; teaching goals checked by the page (see Decisions).

### Instruments the agent brings along

- **Frequency sweep / Bode plot:** step a sine source, `record` the amplitude and phase at each frequency, plot the curve. First target: the tank circuit's resonance peak.
- Parameter sweeps (vary R, plot an output), step response, simple tolerance or Monte Carlo runs.
- A function generator and other sources driven from JavaScript.
- **Figure export:** scope traces, `record()` results, sweeps and Bode plots rendered by the page as SVG in a scientific-paper style (white background, thin lines, real axes with SI units, light grid, legend, optional caption; a dark variant for chat). The agent gets the SVG through the JavaScript tool and shows it in chat or a doc, with no screenshot; PNG on request, CSV of the data alongside. For humans too: "Export as figure" in each scope's menu, a candidate for upstream.

### Firmware in the loop (avr8js)

[Falstad's avr8js demo](https://www.falstad.com/circuit/avr8js/) (source in the repo under `war/avr8js/`) runs Wokwi's avr8js ATmega328 emulator in lockstep with the circuit:

- `sim.ontimestep` runs Δt_sim × clock CPU cycles per circuit time step, so the firmware and the analog circuit share simulated time
- output pins → `setExtVoltage("pin 8", 5 or 0)` on external voltage parts named "pin N"
- input pins ← `getNodeVoltage("pin N") > 2.5`
- `analogRead` ← `getNodeVoltage("A0")` and up, written into the ADC registers

Plan: `agent.loadFirmware(hex)` with the same lockstep loop. The agent writes the sketch and the circuit together and measures the result ("PWM this MOSFET at 20 kHz, what's the ripple?").

Compiling, without depending on Wokwi's public build server:

| Option | What | Use when |
| --- | --- | --- |
| 1. Agent-side compiler | avr-gcc from apt in the agent's workspace (or locally in a code session); bare-metal LED chaser for the ATmega328P compiled to 308 bytes; Arduino package index reachable, so the full Arduino toolchain should work too; hex goes to the page via the JavaScript tool | preferred for agent work: fast turnaround, complex sketches |
| 2. mini-hexi | Wokwi's Docker image `wokwi/mini-hexi`, or the community Flask build server around Arduino's command-line tool | **if the project moves into a container**: a Compile button in the page, with libraries, fully local |
| 3. In-browser compiler | `@horang-corp/avr-gcc-wasm` (about 16 MB of compilers and 38 MB of Arduino files, a v0.2 proof of concept), or Vittascience's Alpine-in-v86 approach | only if fully offline with no agent |
| 4. `hexi.wokwi.com` | the public server the original demo uses | experiments only: sketches leave the machine, no terms for third-party use |

### Firmware: architectures

Decision: in-browser emulators only for now, all running in lockstep with the circuit behind one "MCU adapter" interface: load firmware, run N cycles, read pin states, set pin inputs and ADC values, serial in and out.

| Architecture | Emulator | Status for us |
| --- | --- | --- |
| AVR (ATmega328) | [avr8js](https://github.com/wokwi/avr8js) (Wokwi, TypeScript) | first; Falstad's demo already shows the coupling |
| RP2040 (Raspberry Pi Pico) | [rp2040js](https://github.com/wokwi/rp2040js) (Wokwi, TypeScript; runs Arduino code and MicroPython) | second; same coupling layer |
| RISC-V (ESP32-C3, CH32V003) | custom TypeScript core, as Velxio does | later, if wanted |
| STM32C0 (Cortex-M0+) | rp2040js's Cortex-M0+ core plus new STM32C0 peripheral models | later; plausible but needs peripheral work |
| ESP32 Xtensa, STM32F1/F4 | QEMU or Renode as a backend process | out of scope for now (not in-browser) |

How the coupling works (from Falstad's demo): on every circuit time step, run the CPU cycles that fit in the simulated time that passed; outputs drive external voltage parts named "pin N"; inputs read node voltages with a 2.5 V threshold; analogRead reads nodes named "A0" etc. into the ADC registers.

Prior art: [Velxio](https://github.com/davidmonterocrespo24/velxio) combines avr8js, rp2040js, a TypeScript RISC-V core and ngspice compiled to WebAssembly for the analog side. It is dual-licensed (AGPLv3 or commercial); check compatibility with CircuitJS's GPLv2 before borrowing any code. Wokwi simulates ESP32 and STM32 (STM32C031, STM32L031, STM32F103C8, partially) too, reportedly QEMU-based; that implementation doesn't appear to be open source.

**Why browser-only:** tight lockstep means syncing the CPU and the circuit at every time step (5 µs by default). Inside the page that's a function call; across a process boundary (QEMU, Renode) every sync is a message, so lockstep at that granularity gets slow, and backends would need looser sync with less accurate timing.

**Options ruled out for now:**

- QEMU-based ESP32 emulation: Espressif's own QEMU fork, or the lcgamboa fork Velxio runs on a backend.
- Renode (Antmicro) for STM32: the most complete open STM32 coverage, but a native process; used with a TCP bridge in other projects.
- QEMU compiled to WebAssembly: shown to work for STM32-based firmware (a Pebble emulator), but heavy.
- Cirkit Designer's instruction-accurate ESP32/ESP32-S3 emulator in Rust and WebAssembly: proves in-browser Xtensa is possible, but it's their product, not a library.
- Wokwi for STM32 for comparison: only STM32C031, STM32L031 and STM32F103C8, partially (e.g. no DMA, basic ADC only).

**Speed:** CPU cycles per circuit step = clock × time step. At 5 µs that's 80 cycles for a 16 MHz AVR but 625 for a 125 MHz RP2040, so faster chips slow the whole simulation in the browser. Remedies to try: run the emulated chip at a lower clock where the firmware allows, or use a larger time step when the analog side permits.

### The external-voltage port

The [JavaScript interface](https://www.falstad.com/circuit/jsinterface.html) lets page code drive named external voltage parts and read nodes. Beyond firmware:

- control loops in JavaScript (a PID loop driving a heater model)
- replaying sensor data into a node
- models running elsewhere: the CircuitJS repo has a `websocket/` folder (not yet examined) that may be exactly that bridge

### Big circuits and the agent as tour guide

CircuitJS handles large designs: the gate-level [video circuit of the Commodore PET 2001](https://www.falstad.com/pet2001/) and the [gate-level 6502 pages](https://www.falstad.com/6502/) (whether those run on CircuitJS isn't stated). Here labels, highlighting and notes become a guided tour: "highlight the shift register, now the load pulse, here's why the screen shows snow."

### Accuracy cross-check

Deferred: for now we build for a general audience and accept CircuitJS's limits. CircuitJS ships SPICE and KiCad exporters (they're in the build). Idea: export a circuit, run ngspice (locally or in the agent's workspace), and compare against CircuitJS's result, for when "Falstad-level" accuracy isn't enough. Longer term: ngspice compiled to WebAssembly as an "accurate mode".

### Later: other clients and multiple users

- An MCP server wrapping the same API, so Claude Code and other clients can join; the page stays the same.
- Agent roles: tutor (highlight, ask, freeze and predict; no edits), co-designer (edits, tagged and undoable), exercise author (plants faults, hidden from the student).
- Shared editing state, e.g. with Yjs, for several humans.

## Distribution and agent access

The app stays agent-free and exposes itself over MCP; users bring the agent app they already pay for (Claude Desktop, Claude Code, Codex, Gemini CLI). The target experience is the simulator as an interactive connector in Claude's side panel.

### Why "bring your own agent" via MCP

- **Agent inside our app with the user's subscription:** not possible for Claude. Anthropic doesn't allow third-party products to offer claude.ai login or subscription limits. Programmatic use (Agent SDK, `claude -p`, third-party tools) draws from a separate monthly credit equal to the subscription fee since June 15, 2026, with no rollover ([The Register](https://www.theregister.com/ai-ml/2026/05/14/anthropic-tosses-agents-into-the-api-billing-pool/5240748)). OpenAI offers ChatGPT plan usage to open-source partners ([Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart)). Gemini not checked. Bring-your-own API key always works but means pay-per-use.
- **Our app as an MCP server:** the user types into their own agent app, which is ordinary interactive, first-party use on their normal subscription. No logins or keys in our app.
- **Chat inside our app via ACP** (the Agent Client Protocol editors like Zed use to host Claude Code, Codex and Gemini CLI): technically possible, but for Claude likely counts as programmatic use. Only after MCP works, and after re-reading the then-current terms.

### Stages

1. **Local MCP server plus a browser window (quick start).** One local program (e.g. `npx duplexlab` or a small desktop wrapper) starts the simulator and provides the MCP endpoint; the page connects to it locally and the MCP tools forward into the agent API. Setup is one config snippet, ideally a "Copy setup for Claude / Codex / Gemini" button. Decision: no hosting; everything ships as one local package and the helper serves the page itself, so there's no localhost permission prompt, it works offline, page and MCP tools always match, and the GPL source ships alongside. Packaging (`npx` vs. a self-contained Bun or Deno binary) is decided in the code session.
2. **The simulator as an MCP App in Claude's side panel (target).** [Interactive connectors](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude) show a tool's live UI in a side panel or full screen beside the chat, on web and in Claude Desktop with the new Claude experience (which the user has). The user edits the circuit in the panel; Claude acts only through our MCP tools (no arbitrary JavaScript), which suits the curated API. MCP Apps is an open MCP extension, so other hosts can support it too.
3. **Relay or hosted server for web and mobile.** Claude's mobile apps support only remote connectors, called from Anthropic's servers, so a local server on an iPad or laptop is unreachable. A relay exposes a public HTTPS MCP endpoint with OAuth and forwards calls to the user's open simulator. On iPad: simulator and Claude side by side (Split View or Stage Manager), which also keeps the simulator in the foreground.

### Watch: WebMCP

[WebMCP](https://github.com/webmachinelearning/webmcp) (`navigator.modelContext`) lets a page register tools that an agent working in the browser calls directly, with no port and no bridge. Experimental in Chrome (behind the Experimental Web Platform features flag, in an origin trial; desktop shipping estimated around Chrome 157); other browsers are at the working-group stage. Since `agent.js` already is a set of tools, registering them via WebMCP too is cheap: add it early, once a browser agent we care about supports it. Whether Claude in Chrome or Claude's built-in browser do is not known yet.

### Open points for stage 2

- [ ] Does Claude Desktop show interactive views for *local* MCP servers, or only remote ones? (If only remote, stage 3's relay is needed first.)
- [ ] Does CircuitJS fit the sandbox (strict CSP, sandboxed iframe)? It loads about 150 code files on demand plus circuits and locale files, so it may need a single-file build.
- [ ] Saving and exporting inside the sandbox: downloads and browser storage are often restricted.
- [ ] Can the app send a message into the conversation (e.g. "goal reached")? Possibly part of the MCP Apps spec; would answer the event-push question in Decisions.

## Landscape

No existing tool does shared human-agent editing of a live circuit; the closest are SPICE MCP servers (batch only) and circuitsnap (one direction only).

| Category | Tools | Notes |
| --- | --- | --- |
| Open-source engines | ngspice, Xyce, Gnucap, VACASK, Qucsator | VACASK compiles Verilog-A models with OpenVAF; Qucsator for RF |
| Front-ends | Qucs-S, KiCad, Xschem, eSim | KiCad has ngspice built in |
| Python and symbolic | PySpice, spicelib, Lcapy | Lcapy gives symbolic transfer functions |
| Free but closed | LTspice, QSPICE, Micro-Cap 12, TINA-TI | |
| Different approach | OpenModelica electrical library | multi-domain models |
| SPICE MCP servers | ltspice-mcp, spicelib-mcp, spicebridge, mcp-spice, kicad-mcp-pro | ltspice-mcp (Cognitohazard) covers LTspice, ngspice, QSPICE and Xyce, with an "agentic" tool profile |
| Falstad-related | circuitsnap | sketch or description → CircuitJS link |

CircuitJS lineage: Paul Falstad's original Java applet → Iain Sharp's GWT port ([lushprojects.com/circuitjs](https://lushprojects.com/circuitjs/)) → upstream TypeScript port (2026), with a C++ port in progress.

## Decisions

As of 29 Nov 2026: build for a general audience, no real-time agent, and live with CircuitJS's limits.

1. **Edits:** targeted edits (`set`, `add`, `remove`, `move`, each one undo step) for everyday changes; full replace only for building or restructuring. Parts get permanent IDs instead of list positions. On top of those, user-visible designators (R1, C2, Q1, U1, V1, SW1…): auto-numbered by type with the next free number, no renumbering on delete, renamable by the user, saved in the circuit file as an attribute (needs a CircuitJS patch), shown next to the value with an Options toggle, and used everywhere: agent API, notes, screenshots, chat, SPICE and KiCad exports. Wires get none. Every write says "based on what I last saw" and is refused if the user changed the circuit since, so the user's edit always wins.
2. **Noticing the user's edits:** no real-time push. Users know the workflow and send a message when they want the agent. At the start of each turn the agent gets a summary of what changed, recorded through CircuitJS's undo system, including switch toggles, slider moves and resets.
3. **Goals for interactive teaching:** the agent can set a goal that the page checks continuously, e.g. "V(tank) oscillates between 950 and 1050 Hz". The page shows the user when it's reached and logs it; the agent sees it on its next turn. To investigate: pushing the event into the agent session itself. In Claude Code a background watcher that exits when the goal is hit can wake the agent; MCP notifications probably don't start a new turn in Claude's apps (to verify); in the desktop app the page display is the fallback. Example: build the tank circuit, then ask the user to change it so it resonates at 1 kHz.
4. **Agent output:** explanations and results go in the chat. On the canvas the agent uses an orange highlight (the user's selection stays teal) and notes: the user can drag them anywhere, and a note can be attached to a part or node, with a leader line that follows the part. Several notes at once, each dismissable. No status panel.
5. **Accuracy:** accept CircuitJS's limits. The ngspice cross-check is deferred.
6. **Build and tests (session 1):** the build is a dependency-free Node script (`scripts/build.mjs`), so a fresh clone needs only Node and git; no Python. Tests are Playwright Test in TypeScript against the built `dist/`, with assertions on measured numbers. The app-exposure flag in the fork is `?agent` or `window.CIRCUITJS_AGENT = true`, next to upstream's `?uitest`.
7. **Helper, first slice (stage 1):** one Node program, `duplexlab` (`helper/`), does three jobs on one port: serves `dist/` on `127.0.0.1` (default 8765), takes the page's WebSocket on `/bridge`, and is an MCP server over stdio whose tools forward to `window.agent`.
   - **Runtime and packaging:** Node (22+) and `npx` for now, not a Bun or Deno binary: the build already needs Node, the MCP SDK is a Node library, and Claude Code users have Node. The helper is TypeScript compiled with `tsc` to `helper/dist/` (Node won't strip types inside `node_modules`, so `npx duplexlab` needs JavaScript). Dependencies: `@modelcontextprotocol/sdk`, `ws`, `zod` (all MIT, as is everything they pull in). A self-contained binary stays an option for people without Node.
   - **Port busy:** if another DuplexLab helper owns the port (identified by `/duplexlab/helper.json`), the new one doesn't fail or pick another port: it relays its calls through the owner over `/relay`, so there's one page and one URL. When the owner exits, a relaying helper takes the port over and the page's bridge reconnects to it (it retries every 0.5–3 s). Any other program on the port is an error asking for `--port`.
   - **Several pages:** the most recently connected one gets the calls; the others stay connected as fallbacks. A helper opens the browser at startup only if no page (re)connects within 3.5 s, so a tab left open from an earlier run gets reused.
   - **Security:** `/bridge` only accepts an Origin of the helper's own `http://localhost:<port>` or `http://127.0.0.1:<port>` (any website could otherwise drive a localhost socket); `/relay` only accepts connections without an Origin (local processes, not browsers); every request needs a localhost Host header (against DNS rebinding). The bridge only runs in pages the helper serves: the helper injects `window.DUPLEXLAB_BRIDGE` into the HTML, so the page served any other way stays quiet.
   - **No page connected:** a tool call waits up to 8 s for one (the helper just opened the browser), then fails with "open http://localhost:8765/".
   - **Tools:** `status`, `get_circuit`, `changes`, `set_circuit`, `parts`, `probe`, `record`, `control` (run/pause/reset/step/fit), `highlight`, `say`, `scope`, `screenshot`; since then `scopes`, `scope_set`, `scope_action`, `scope_read`, `properties`, `set_properties`, `settings`, `set_settings`. Screenshots are taken by the page (`agent.screenshot()`: the CircuitJS canvas plus the id/net overlay and the note box, as PNG), so they work without browser automation. `record` got a real-time `timeout`, because a background tab barely simulates.
8. **Fork workflow (29 Nov 2026):** one branch, `duplexlab` (the fork's default), instead of the planned `patches` + `duplexlab` pair: a second branch only duplicated what a cherry-pick onto upstream gives when a change is offered. Upstream is merged in, never rebased onto, so every commit the submodule ever pinned stays reachable and no force-push is needed; the cost is a less tidy history, and a conflict resolved in a merge may have to be resolved again when cherry-picking for upstream. If the patch stack grows, switching to rebase plus a tag on each old tip is possible. Upstream candidates are issues in the fork labeled `upstream` (commit IDs, draft PR text, status, link to the upstream PR); no tags, since those can't carry status and would repeat the issue's commit list. Offers are cherry-picked onto `upstream/dev-ts`, not `master` (30 Nov 2026): Paul merges PRs into `dev-ts` and merges that into `master` later, and `dev-ts` has moved on (e.g. the touch layout), so an offer is built and tested there and may need its conflicts resolved again. Our `duplexlab` branch still merges `upstream/master`.
