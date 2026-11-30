# Tests

Playwright Test specs that drive the built page (`dist/`) through `window.agent`, the way an
agent does, and assert on measured numbers. Expected values come from the circuit formulas
where there is one; each tolerance has a comment next to it saying why it is that wide.

## Running

```
npm ci && npx playwright install chromium   # once
npm run build                               # the tests run against dist/
npm test                                    # all specs
npx playwright test tank                    # one spec file
DUPLEXLAB_TEST_PORT=8771 npm test           # another port, e.g. when a second checkout is testing too
```

Playwright starts `scripts/serve.mjs` on port 8766 (or `DUPLEXLAB_TEST_PORT`) and reuses a
server already running there outside CI. After changing `agent/agent.js`, rebuild first
(`node scripts/build.mjs --no-cjs` is enough). Every measured value is attached to its test as
a "measured" annotation (`npx playwright show-report` shows them).

Waveforms are recorded over *simulated* time from a reset (`recordFromReset` in
`fixtures.ts`: pause, reset and the start of the recording happen in one synchronous block),
with every time step kept as a sample, so the numbers are the same on every run and on every
machine. The speed slider is turned up for that; it only changes wall-clock speed.

## Specs

| Spec | What it checks |
| --- | --- |
| `smoke.spec.ts` | the page loads with `window.agent` and `window.__app`; plain `circuitjs.html` doesn't expose `__app` |
| `tank.spec.ts` | LC tank 10 µF ‖ 10 mH ‖ 1 kΩ: rings at ωd/2π ≈ 503 Hz (±2 %, from zero crossings), decays with τ = 2RC = 20 ms (±5 %, fit to the peaks), v(20 ms) ≈ 1.68 V from the closed-form solution (±10 %) and the envelope peak there (±3 %); `record()` runs 20,000 steps in under 15 s with the speed slider at its default (it used to take 2 min), leaves the slider and the stored speed alone, and its `stats.freq` is within 0.2 % of 503 Hz; the scope's frequency readout shows on every redrawn frame from 6 ms after a reset (within 1 % of 503 Hz; it flickered for ~15 periods before), and `record()` reports the same frequency as `CircuitJS1.measureFrequency` |
| `amplifier.spec.ts` | common-emitter amplifier from the cheat sheet: collector at 5.5 V (±10 %), forward active judged from VBE and VCE, gain 246 (±10 %) and against gm·RC from the measured bias |
| `basics.spec.ts` | `parts()` on the LRC example (wires only on request); `record()` there rings at 1/(2π√LC) ≈ 41 Hz, and its `stats.freq` agrees with the test's own crossing count to 0.2 %; classic-text `setCircuit` (RC low-pass: ripple, mean and frequency against the formula); probes by label, net, point and id agree; `step(n)`; bad ids and signals throw; labels/net overlay is drawn and cleared; `highlight()` selects; `say()` shows the note |
| `editing.spec.ts` | one Ctrl+Z undoes an agent edit (circuit and undo stack back to before); a human delete (hover + Delete key) shows up in `changes()`, `status().unseenChanges` and `activity()`; unreadable input to `setCircuit` leaves the circuit and undo stack unchanged; no spurious unseen changes or "human" log entries after an agent edit that contains a text part |
| `pins.spec.ts` | post order of every part in AGENT.md's cheat sheet (positions), plus small circuits that only work with the documented pins: source polarity, op-amp follower, diode forward current, NPN IC/IB = β |
| `properties.spec.ts` | `setProperties` turns a DC source into a 1 kHz sine (frequency ±0.5 % from zero crossings, amplitude through the divider ±0.2 %) and one undo restores it; a resistor set as `"2k2"` gives the divider ratio (±0.1 %); checkboxes, field indices, Other Options (time step, solver); bad fields, values and choices throw and leave the circuit alone; a value a part ignores silently is reported |
| `settings.spec.ts` | `setSettings`: the time step shows in the XML and in the steps `record` takes (500 in 1 ms at 2 µs, ±1 %); adjustable time step with its minimum in either order; the three sliders (steps per frame from the speed slider's formula, clamping); Options menu check items (small grid halves the grid, power and voltage colors exclude each other), voltage range, solver; one undo restores; unknown keys throw |
| `scopes.spec.ts` | a scope on a labeled node with `timePerDiv` and readouts: `readScope` data (min/max ±2 V ±1 %, frequency from its zero crossings ±1 %) and drawn texts (RMS, P-P, frequency ±1 %); `setScope`: current and power plots (peak 2 mA, peak 4 mW and mean 2 mW in R1), manual scale per channel, divisions, trigger, speed, label; add to an existing scope, hidden current plots, X/Y, remove a plot, stack, remove, combine, separate all; undocked scopes (dock, undock, remove, `clearScopes`); one undo per scope change; error messages |
| `theme.spec.ts` | overlay colors in the light and dark UI themes (`?theme=`) and on both canvas backgrounds, as WCAG contrast: note box text against its background ≥ 4.5:1 and its border ≥ 3:1, a light box in the light theme and a dark one in the dark theme, and `screenshot()` paints the box in its on-screen color (±2 per channel); `#id` and net tags, read from the overlay's pixels: text ≥ 4.5:1 against the tag, tag ≥ 3:1 against the canvas, different colors on the black and the white canvas, the same in either UI theme |
| `helper.spec.ts` | the `duplexlab` helper end to end over MCP: tool list, waiting for a page, the LC tank through `set_circuit`/`record` (≈500 Hz ±2 %), parts/probe/highlight, properties, settings and scopes (`set_properties` to a 1 kHz sine, `scope` with settings, `scope_read` sees ±2 V and an RMS readout), screenshots, relaying through a second helper, the WebSocket Origin check |
| `hooks.spec.ts` | the Claude Code hook `scripts/hooks/no-upstream-links.mjs`: blocks `gh` writes (command line, heredocs, body files) to our repos and commit messages here that would link to an upstream issue; lets through code spans and blocks, writes to `pfalstad/circuitjs1` itself, reads, and the submodule's commits; exit code 2 with the reason on stderr |
| `view.spec.ts` | the note box sits inside the circuit area with its bottom just above the scopes, at two window sizes; scopes added by the agent don't count as unseen changes |

`fixtures.ts` has the shared helpers (the `agentPage` fixture, which also fails a test on any
uncaught page error; `setCircuit`, `recordFromReset`, frame waits, zero crossings, peaks,
`expectNear`), `circuits.ts` the circuits the specs load.

## Reference data

`npm run tags` (`scripts/tags.mjs`) loads every example circuit bundled with CircuitJS into the
built page and regenerates `reference/part-tags.json`: one example line, the first file and a
count for each `tag|ElementClass` pair, plus `tag|-` for top-level tags that aren't parts
(model and subcircuit definitions, scopes, sliders).
