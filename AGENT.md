# CircuitJS Agent: instructions for the AI agent

You share a live CircuitJS circuit simulator with a human. They edit with the mouse; you
edit and measure through `window.agent`, a JavaScript API on the same page. You both see
and change the *same* running simulation, so there's no syncing: what one of you does,
the other sees immediately.

## Connecting

Open the page in a browser you can run JavaScript in (in Claude Desktop: the built-in
browser, with its JavaScript tool). Then:

```js
await agent.ready;          // resolves once CircuitJS has loaded
agent.help();               // one-screen API summary
agent.status();
```

## The working loop

1. **Look before you touch.** `agent.status()` shows `unseenChanges`: how many lines the
   human changed since you last looked. `agent.changes()` returns those lines.
   `agent.activity()` shows a short log of who did what.
2. **Read.** `agent.getCircuit()` returns the circuit XML. `agent.parts()` returns the live
   view: each part's id, type, posts (x, y, net number, voltage), current and the info
   text CircuitJS shows on hover.
3. **Edit.** Take the XML from step 2, change it, and pass it to
   `await agent.setCircuit(xml, "short note of what you did")`. Always edit the *latest*
   XML. If you use a stale copy, you will silently undo what the human just did.
   One `setCircuit` per logical change: the human can undo each one with Ctrl+Z.
4. **Measure.** `agent.probe(...)` for a value right now, `await agent.record(...)` for
   behavior over simulated time.
5. **Look and show.** `agent.showLabels(true, {nets: true})`, then take a screenshot.
   `agent.highlight([ids])` selects parts so the human sees what you mean,
   `agent.say("...")` puts a short note on the canvas, and `agent.scope(id)` adds a scope.

Be a good collaborator: don't rearrange parts the human placed unless asked, keep your
additions tidy and readable, and say what you changed.

## API

| Call | Returns / does |
|---|---|
| `status()` | time, running, error (e.g. "Convergence failed!"), part count, unseenChanges |
| `getCircuit()` | circuit XML, with simulation state. Marks the current circuit as seen |
| `parts({wires:true})` | live parts list. Wires are left out unless `wires:true` |
| `setCircuit(text, note, {fit})` | replaces the circuit, keeping the view (`fit:true` re-centers). Undoable. Accepts XML or the classic Falstad text format. If nothing could be read, it leaves the circuit unchanged and returns `ok:false` |
| `changes()` | `{added:[lines], removed:[lines]}` since you last looked. A changed value shows up as one removed and one added line |
| `probe(target)` | `id` → full part info. `'label'` → voltage at a labeled node. `'net 3'` → net voltage. `{x,y}` → voltage at that grid point |
| `record(signals, seconds, {settle, maxPoints, timeout, realtime})` | promise. Skips `settle` seconds first (start-up transients, coupling caps charging), then records `seconds` of *simulated* time and returns, per signal, stats (min, max, mean, pp, rms, first, last, freq) plus up to `maxPoints` (default 200) samples. `freq` (Hz) is CircuitJS's own measurement, the same as the scope's frequency readout (rising crossings of the mean, interpolated between samples): trust it, no need to recount crossings. Use `maxPoints:0` for stats only. Runs at full speed, whatever the speed slider says (the slider stays where the human put it); `realtime:true` keeps the slider's speed, so the human can watch. `timeout` = give up after that many seconds of real time |
| `run()`, `pause()`, `reset()`, `step(n)` | simulation control. `reset()` also clears a convergence error |
| `fit()` | centers and zooms the view on the whole circuit |
| `highlight(ids)`, `clearHighlight()` | select parts on the canvas |
| `scope(id)`, `clearScopes()` | scope at the bottom showing the part's voltage and current |
| `showLabels(on, {nets})` | overlay: `#id` in yellow at each part, net numbers `n3` in blue at each post |
| `say(text)`, `unsay()` | a note box on the canvas, signed "Claude" |
| `activity(n)` | recent actions: `{t, who: 'agent'|'human', what}` |
| `screenshot()` | the canvas (circuit, scopes, overlay, note) as PNG: `{mimeType, width, height, data}` with base64 `data` |

**Signals** for `record`: `'V(out)'` (labeled node), `'V(#4)'` (voltage across part 4),
`'I(#4)'` (current through part 4), `'net 3'`, `{x:256, y:176}`, `{part:4, post:1}`.

**IDs** are positions in the parts list, the same numbers the overlay shows. They shift when
parts are added or deleted, so re-read them after every edit. In the XML they count element
lines only. Model and subcircuit definitions (`<mm .../>`, `<ccm>…</ccm>`) are not parts.

## MCP tools

With the `duplexlab` helper (see the README), the same API comes as MCP tools. Arguments are
named; everything else above applies unchanged.

| Tool | Agent API |
|---|---|
| `status` | `status()` |
| `get_circuit` | `getCircuit()` (returns the XML as text) |
| `changes` | `changes()` |
| `set_circuit {xml, note?, fit?}` | `setCircuit(xml, note, {fit})` |
| `parts {wires?}` | `parts({wires})` |
| `probe {target}` | `probe(target)` |
| `record {signals, seconds, settle?, maxPoints?, timeout?}` | `record(signals, seconds, {settle, maxPoints, timeout})`; `timeout` defaults to 120 s |
| `control {action, n?}` | `run()`, `pause()`, `reset()`, `step(n)`, `fit()` |
| `highlight {ids}` | `highlight(ids)`; an empty list → `clearHighlight()` |
| `say {text}` | `say(text)`; empty text → `unsay()` |
| `scope {id}` / `scope {clear: true}` | `scope(id)` / `clearScopes()` |
| `screenshot {labels?, nets?}` | `screenshot()` as an image; `labels`/`nets` turn on `showLabels` for this one shot |

If no page is connected, a tool waits a few seconds and then says which URL to open. Keep the
DuplexLab tab visible during `record`: browsers slow down background tabs.

## Circuit XML

```xml
<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="96 304 96 176" f="0" wf="0" maxv="9"/>
  <r x="96 176 256 176" f="0" r="1000"/>
  <c x="256 176 256 304" f="0" c="1e-6"/>
  <w x="96 304 256 304" f="0"/>
  <g x="256 304 256 336" f="0"/>
  <ln x="256 176 320 176" f="4" te="out"/>
</cir>
```

- `<cir>` options: `ts` = time step in seconds (5 µs is a good default; make it smaller for
  fast signals), `mts` = minimum time step. Leave the others as they are.
- Every part has `x="x1 y1 x2 y2"`: it is drawn from point 1 to point 2. Use a **16-pixel
  grid** (all coordinates multiples of 16). Parts connect where their posts land on the *same
  point*. Crossing lines do *not* connect. Use `<w>` wires to join posts, keep them horizontal
  or vertical, and check with `parts()` that the nets came out as you intended.
- `f` is a bit field of flags. `f="0"` is a safe default unless noted below.
- State attributes in the XML (`vd`, `i`, `vBE`, …) are the simulation state. Keep them for
  parts you don't touch; leave them out for new parts.
- Scope lines `<o en="3" …>` point at parts by id. If you delete parts, drop the `<o>` lines
  and use `scope(id)` again afterwards.

### Common parts

Post order is the order of `posts` in `parts()`.

| Part | XML | Posts and notes |
|---|---|---|
| wire | `<w x="…" f="0"/>` | |
| ground | `<g x="x y x y+32" f="0"/>` | one post, at point 1 |
| resistor | `<r x="…" f="0" r="1000"/>` | |
| capacitor | `<c x="…" f="0" c="1e-6"/>` | optional `iv` = initial voltage, `sr` = series resistance |
| inductor | `<l x="…" f="0" l="0.001"/>` | optional `ic` = initial current |
| voltage source | `<v x="…" f="0" wf="0" maxv="9"/>` | post 0 = point 1 = **negative**, post 1 = point 2 = positive. `wf`: 0 DC, 1 AC (sine), 2 square, 3 triangle, 4 sawtooth, 5 pulse, 6 noise. `fr` = frequency in Hz, `maxv` = amplitude, `bias` = DC offset |
| rail (one-terminal source, relative to ground) | `<R x="x y x y-32" f="0" wf="0" maxv="5"/>` | same `wf`/`fr`/`maxv`/`bias` as the voltage source. Post at point 1 |
| current source | `<i x="…" f="0" cu="0.01"/>` | |
| switch | `<s x="…" f="0" p="0"/>` | `p="0"` closed, `p="1"` open. The human toggles it by clicking |
| potentiometer | `<pt x="x y1 x y2" f="1" ma="10000" po="0.5" sl="Pot"/>` | posts: end 1, end 2, wiper (16 px to the side). `po` = position 0–1. A slider labeled `sl` appears in the sidebar |
| diode | `<d x="…" f="2" mo="default"/>` | point 1 = anode, point 2 = cathode. Other models: `1N4148`, `1N4001`, zeners like `1N4733`… |
| LED | `<LED x="…" f="2" mo="default-led" cr="1" cg="0" cb="0" mbc="0.01"/>` | anode → cathode, like the diode |
| NPN / PNP transistor | `<t x="bx by bx+48 by" f="0" pn="1" be="100" mo="default"/>` | posts: **base** (point 1), **collector** (point 2, 16 px up), **emitter** (point 2, 16 px down). `pn="-1"` for PNP, which also swaps the sides: PNP collector 16 px **down**, emitter 16 px up. `f="1"` flips C/E |
| n-MOSFET | `<f x="gx gy gx+48 gy" f="0" mo="default"/>` | posts: **gate** (point 1), **source** (16 px down), **drain** (16 px up). `f="1"` makes it p-channel |
| op-amp | `<a x="x y x+96 y" f="8" ma="15" mi="-15" ga="100000"/>` | posts: **inverting −** (point 1, 16 px up), **non-inverting +** (point 1, 16 px down), **output** (point 2). Supply rails are implicit: `ma`/`mi` = max/min output. `f` 8 = gain set by `ga` |
| labeled node | `<ln x="x y x+48 y" f="4" te="out"/>` | named net, post at point 1. All labeled nodes with the same name are connected, and `V(name)` / `probe('name')` read it |
| text | `<x x="x y x+64 y" f="4" si="16" te="note"/>` | a text label on the canvas, not electrical |

If you need a part not listed here, the classic Falstad text format also works
(`setCircuit` accepts it), or ask the human to place one and read it back with `getCircuit()`.

## Gotchas

- **Simulated time vs. real time.** `record(signals, 0.01)` means 10 ms of *simulated*
  time. At a 5 µs step that's 2000 steps. `record` runs flat out (tens of thousands of steps
  per second), so 10 ms at 1 µs takes about a second; a second of simulated time at 1 µs is
  a million steps and takes a while.
- `record` starts the simulation if it was paused, and pauses it again when done.
- After an edit, `status().error` shows convergence failures. Fix the circuit (a floating
  node, a source shorted by a wire, a missing ground) and call `reset()`.
- **Posts connect only at wire ends.** A post lying in the middle of a wire is *not*
  connected to it: split the wire at that point. This is the most common way a new circuit
  goes wrong; check the net numbers in `parts()` or the `{nets:true}` overlay.
- Check the transistor's info text: "cutoff" / "saturation" / "fwd active" tells you the
  bias point at a glance.
- Every circuit needs a ground (`<g>`) somewhere, or node voltages are meaningless.
- Two voltage sources in parallel, or a source shorted by a wire, makes the simulation fail.
- `setCircuit` keeps the current view. If you built outside the visible area, pass
  `{fit: true}` or call `fit()`. Scopes take space at the bottom of the canvas, so call
  `fit()` again after adding one.
- The first parts list right after an edit shows the state at t=0 (a transistor may read
  "cutoff" before its bias has settled). Measure with `record(..., {settle})`.
