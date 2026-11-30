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
   `agent.say("...")` puts a short note on the canvas, and `agent.addScope(id)` adds a scope.
6. **Tune.** `agent.setProperties(id, {...})` changes a part's values (a source's waveform,
   frequency, amplitude), `agent.setScope(i, {...})` what a scope shows, `agent.setSettings({...})`
   the time step and display options.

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
| `scopes()`, `addScope(…)`, `setScope(…)`, `scopeAction(…)`, `readScope(…)`, `removeScope(i)`, `clearScopes()` | scopes: see [Scopes](#scopes). `scope(id)` = `addScope(id)` |
| `properties(id)`, `setProperties(id, values, note)` | a part's edit-dialog fields (source waveform, frequency, …): see [Part properties](#part-properties). `'options'` instead of an id = the Other Options dialog |
| `settings()`, `setSettings(values, note)` | time step, speed sliders, voltage range, display options: see [Settings](#settings) |
| `showLabels(on, {nets})` | overlay: `#id` in yellow at each part, net numbers `n3` in blue at each post (darker amber and blue on a white background) |
| `say(text)`, `unsay()` | a note box on the canvas, signed "Claude" |
| `activity(n)` | recent actions: `{t, who: 'agent'|'human', what}` |
| `screenshot()` | the canvas (circuit, scopes, overlay, note) as PNG: `{mimeType, width, height, data}` with base64 `data` |

Every change through `setProperties`, `setSettings` and the scope calls is one undo step for the
human (Ctrl+Z) and is logged in `activity()`; it doesn't count as an unseen human change.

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
| `scopes` | `scopes()` |
| `scope {id \| label, to?, floating?, settings?}` / `scope {clear: true}` | `addScope(id or label, {...settings, to, floating})` / `clearScopes()` |
| `scope_set {index, settings}` | `setScope(index, settings)` |
| `scope_action {action, index?, plot?}` | `scopeAction(index, action, plot)`; the `…All` actions without index |
| `scope_read {index, maxPoints?}` | `readScope(index, {maxPoints})` |
| `properties {target}` | `properties(id or "options")` |
| `set_properties {target, values, note?}` | `setProperties(target, values, note)` |
| `settings` / `set_settings {values, note?}` | `settings()` / `setSettings(values, note)` |
| `screenshot {labels?, nets?}` | `screenshot()` as an image; `labels`/`nets` turn on `showLabels` for this one shot |

If no page is connected, a tool waits a few seconds and then says which URL to open. Keep the
DuplexLab tab visible during `record`: browsers slow down background tabs.

## Part properties

Everything in a part's edit dialog (what the human gets by double-clicking it), field by field.
This is how to change a source's waveform, frequency, amplitude, offset, duty cycle or phase,
a resistor's value, a switch's position, and so on, without rewriting the XML.

```js
agent.properties(0)
// {id: 0, type: "Voltage", fields: [
//   {index: 0, name: "Voltage", kind: "number", value: 5},
//   {index: 1, name: "Waveform", kind: "choice", options: ["D/C","A/C","Square Wave",…], value: "D/C"},
//   {index: 2, name: "DC Offset (V)", kind: "number", value: 0}, …]}
agent.setProperties(0, {Waveform: "A/C", "Max Voltage": 4, Frequency: "1k"}, "1 kHz test signal")
```

- **Fields** by name, case-insensitive; the part in parentheses can be left out (`"Frequency"`
  for `"Frequency (Hz)"`). Or by index. Names are CircuitJS's English names, whatever language
  the human's UI shows.
- **Order matters.** Fields are set one after the other, as listed, and a choice can change the
  fields after it: a DC source has no frequency until its waveform is AC, and "Voltage" becomes
  "Max Voltage". Set the choice first (an object keeps its key order, except for number keys).
- **Values:** numbers, or strings with SI prefixes (`"10k"`, `"4.7u"`, `"2k2"`, `"1meg"`); `true`/`false`
  for checkboxes; a choice by option text or index; text and colors (`"#ff8000"`) as strings;
  `true` presses a button.
- **Errors** throw with the field's name: an unknown field (the message lists them all), a
  value out of range, or a value the part quietly ignored ("… was not accepted; it is still
  1000"). Fields before the failing one stay set.
- A slider on the field (the human's "Sliders…") follows the new value.
- `properties('options')` / `setProperties('options', …)` is the **Other Options** dialog
  (time step, voltage color range, colors, decimal digits, solver, …); `setSettings` covers the
  common ones by short names. "Change Language" is refused (it reloads the page).

## Settings

```js
agent.settings()
// {running, time, timeStep: 5e-6, adjustTimeStep: false, minTimeStep, currentTimeStep,
//  speed: 172, speedRange: [0, 259], stepsPerFrame, currentSpeed: 50, powerBrightness: 50,
//  voltageRange: 5, autoDCOnReset, solver: "auto", showCurrent: true, showVoltage: true, …}
agent.setSettings({timeStep: "1u", showCurrent: false})
```

| Setting | What it is |
|---|---|
| `timeStep` | the (maximum) time step in seconds; `<cir ts>` |
| `adjustTimeStep`, `minTimeStep` | let CircuitJS shrink the step when needed, down to `minTimeStep` (set in one call in any order) |
| `speed` | "Simulation Speed" slider, 0–259; `stepsPerFrame` (read-only) is what it means: 0.1·e^((speed−61)/24) time steps per frame. Only wall-clock speed, not the waveforms |
| `currentSpeed`, `powerBrightness` | the other two sidebar sliders, 1–99 |
| `voltageRange` | volts for full voltage color |
| `solver` | `"auto"`, `"dense"` or `"sparse"` |
| `autoDCOnReset` | find the DC operating point on reset |
| `decimalDigits`, `shortDecimalDigits`, `minFrameRate`, `showPropsOnCreate`, `showPropsOnClick`, `developerMode` | from Other Options |
| `showCurrent`, `showVoltage`, `showPower`, `showValues`, `smallGrid`, `toolbar`, `crossHairs`, `europeanResistors`, `showOhm`, `iecGates`, `whiteBackground`, `conventionalCurrent`, `disableEditing`, `mouseWheelEdit` | the Options menu's check items. `showVoltage` and `showPower` exclude each other, as in the menu |
| `running` | run or pause |

## Scopes

Scopes sit at the bottom of the canvas (docked) or on the canvas (undocked, a `Scope` part).
They are numbered docked first, then undocked; the numbers shift when a scope goes away.

```js
agent.addScope("out", {frequency: true, rms: true, timePerDiv: "0.5m"})   // labeled node "out"
agent.addScope(4, {voltage: false, current: true})                        // part 4's current
agent.addScope(7, {to: 0})                                                // part 7 into scope 0
agent.scopes()            // [{index, docked, column, title, label, plots: [{plot, part, label, quantity, units, color, …}],
                          //   speed, timePerDiv, timeSpan, scaleMode, divisions, readouts: {...}, xy, trigger}]
agent.setScope(0, {scaleMode: "manual", channels: [{plot: 0, scale: "1m"}], trigger: {mode: "normal", level: 0.5}})
agent.readScope(0)        // what it shows now, see below
agent.scopeAction(1, "combine"); agent.removeScope(0); agent.clearScopes()
```

A scope shows a part or a labeled node, not a bare net: to watch a net, put a labeled node
(`<ln>`) on it first. A new scope plots voltage, plus current when "Show Current" is on
(a transistor: Vce).

**`setScope(index, settings)`** (also the `settings` of `addScope`); give only what changes:

| Setting | Values |
|---|---|
| plotted quantities | `voltage`, `current`, `power`, `resistance`, `charge` (capacitors), transistors: `ib`, `ic`, `ie`, `vbe`, `vbc`, `vce`: `true`/`false`. `current: false` hides the current plots but keeps them (`hiddenPlots`) |
| readouts | `peak`, `negativePeak`, `peakToPeak`, `frequency`, `average`, `rms`, `dutyCycle`, `phaseAngle`, `showScale` (H and V per division), `extendedInfo` (the part's info text): `true`/`false` |
| spectrum | `spectrum` (FFT), `logSpectrum` |
| horizontal | `timePerDiv` (seconds; the nearest power-of-two `speed` is used) or `speed` (time steps per pixel, 1–1024). Scopes stacked in one column share the speed |
| vertical | `scaleMode`: `"auto"` (steps of 2), `"max"` (follows the maximum), `"manual"`; `divisions` (manual, default 8); `channels: [{plot, scale, position, acCoupled}]`: units per division (switches to manual), offset −200…200 (100 = half the height up), AC coupling (voltage plots) |
| X/Y | `xy`: `"xy"` (plot `xyY` against plot `xyX`), `"vi"` (voltage against current), `"vceVsIc"`, or `false`; `xyIncludeOrigin`, `xyAlignX` |
| trigger | `trigger: {mode: "free"\|"normal"\|"auto", edge: "rising"\|"falling", level, source}` (source = plot index) |
| label | `label`: custom text, `null` for the default |

**`scopeAction(index, action, plot)`**: the scope's right-click menu: `remove`, `stack` (onto
the scope before it), `unstack`, `combine` (merge into the scope before it), `removePlot`
(plot index), `reset`, `dock`, `undock`, `saveAsDefault` (new scopes get these settings, in
the human's browser). Without an index, the Scopes menu: `stackAll`, `unstackAll`,
`combineAll`, `separateAll`. Returns `scopes()`.

**`readScope(index, {maxPoints})`**: what the scope displays right now: the settings as in
`scopes()`, plus per plot `stats` (min, max, pp, mean over the screen, `columns`, `seconds`),
`unitsPerDiv`, and the trace as `t` (seconds from the left edge), `min`, `max` per pixel column,
merged down to `maxPoints` (default 200; 0 for stats only); and `texts`: the text the scope
draws, as the human reads it (`"Max=2 V"`, `"P-P=4 V"`, `"1.412 Vrms"`, `"998.89 Hz"`, the label).
Parts of the screen the simulation hasn't reached yet read 0. The readouts are the scope's own
estimates (its frequency is a few per mille off); measure with `record` when the number matters.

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
  and use `addScope(id)` again afterwards. To change scopes, sources or settings, prefer
  `setScope`, `setProperties` and `setSettings` over editing the XML.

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
