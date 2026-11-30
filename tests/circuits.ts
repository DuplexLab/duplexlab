// Circuits the specs load. Component values are repeated as constants so the tests can compute
// the expected numbers from them.

// LC tank: C ‖ L ‖ R, the capacitor starts charged to V0 and the inductor without current.
export const TANK_VALUES = { C: 10e-6, L: 10e-3, R: 1000, V0: 5, ts: 1e-6 };
export const TANK = `<cir f="1" ts="0.000001" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <c x="240 160 240 320" f="0" c="0.00001" iv="5"/>
  <l x="400 160 400 320" f="0" l="0.01"/>
  <r x="560 160 560 320" f="0" r="1000"/>
  <w x="240 160 400 160" f="0"/>
  <w x="400 160 560 160" f="0"/>
  <w x="240 320 400 320" f="0"/>
  <w x="400 320 560 320" f="0"/>
  <g x="400 320 400 352" f="0"/>
  <ln x="560 160 624 160" f="4" te="tank"/>
  <x x="240 96 304 96" f="4" si="20" te="LC tank: 10 µF, 10 mH, f0 ≈ 503 Hz. Press Reset to ring it again"/>
</cir>`;

// Common-emitter amplifier: 12 V rail, R1 47k / R2 10k divider, Rc 4.7k, Re 1k bypassed by
// 100 µF, 10 mV 1 kHz input through 10 µF. Plus a diode and a switch that aren't connected
// to anything. Part 13 is the input source, the label "out" sits on the collector.
export const CE_AMP = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <R x="320 96 320 64" f="0" wf="0" maxv="12"/>
  <w x="208 96 320 96" f="0"/>
  <r x="208 96 208 240" f="0" r="47000"/>
  <r x="208 240 208 400" f="0" r="10000"/>
  <r x="320 96 320 224" f="0" r="4700"/>
  <t x="208 240 320 240" f="0" pn="1" be="100" mo="default"/>
  <r x="320 256 320 400" f="0" r="1000"/>
  <c x="352 256 352 400" f="0" c="0.0001"/>
  <w x="320 256 352 256" f="0"/>
  <w x="208 400 320 400" f="0"/>
  <w x="320 400 352 400" f="0"/>
  <g x="208 400 208 432" f="0"/>
  <c x="112 240 208 240" f="0" c="0.00001"/>
  <R x="112 240 64 240" f="0" wf="1" fr="1000" maxv="0.01"/>
  <ln x="320 224 384 224" f="4" te="out"/>
  <x x="80 48 144 48" f="4" si="16" te="CE amp"/>
  <d x="480 96 480 160" f="2" mo="1N4148"/>
  <s x="560 96 624 96" f="0" p="1"/>
</cir>`;

// RC low-pass in the classic Falstad text format: a 0–5 V, 500 Hz square-wave rail into
// 1 kΩ and 1 µF, output labeled "out". Part 1 is the resistor.
export const RC_VALUES = { R: 1000, C: 1e-6, f: 500, vLow: 0, vHigh: 5 };
export const RC_CLASSIC = `$ 1 0.000005 10 50 5 50
R 96 176 96 96 0 2 500 2.5 2.5 0 0.5
r 96 176 256 176 0 1000
c 256 176 256 304 0 0.000001 0
g 256 304 256 336 0
w 256 176 368 176 0
207 368 176 416 176 4 out
`;

// A voltage source (part 0, DC 5 V) driving a divider of two 1 kΩ resistors (parts 1 and 2),
// the midpoint labeled "out". With an AC waveform, out swings at half the source amplitude.
export const DIVIDER_VALUES = { V: 5, R1: 1000, R2: 1000 };
export const DIVIDER = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="96 304 96 176" f="0" wf="0" maxv="5"/>
  <r x="96 176 256 176" f="0" r="1000"/>
  <r x="256 176 256 304" f="0" r="1000"/>
  <w x="96 304 256 304" f="0"/>
  <g x="256 304 256 336" f="0"/>
  <ln x="256 176 320 176" f="4" te="out"/>
</cir>`;
