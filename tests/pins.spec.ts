// Post (pin) order of the parts in AGENT.md's cheat sheet (geo.py): first the geometry for
// every row, then a few small circuits that only work if the pins are what AGENT.md says.
import { test, expect, expectNear, setCircuit, parts, recordFromReset } from "./fixtures";

const ALL = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <w x="16 16 64 16" f="0"/>
  <g x="96 16 96 48" f="0"/>
  <r x="128 16 192 16" f="0" r="1000"/>
  <c x="224 16 288 16" f="0" c="1e-6"/>
  <l x="320 16 384 16" f="0" l="0.001"/>
  <v x="416 64 416 16" f="0" wf="0" maxv="9"/>
  <R x="480 64 480 32" f="0" wf="0" maxv="5"/>
  <i x="528 16 592 16" f="0" cu="0.01"/>
  <s x="624 16 688 16" f="0" p="0"/>
  <pt x="720 16 720 112" f="1" ma="10000" po="0.5" sl="Pot"/>
  <d x="16 160 80 160" f="2" mo="default"/>
  <LED x="112 160 176 160" f="2" mo="default-led" cr="1" cg="0" cb="0" mbc="0.01"/>
  <t x="208 160 256 160" f="0" pn="1" be="100" mo="default"/>
  <t x="304 160 352 160" f="0" pn="-1" be="100" mo="default"/>
  <t x="400 160 448 160" f="1" pn="1" be="100" mo="default"/>
  <f x="496 160 544 160" f="0" mo="default"/>
  <f x="592 160 640 160" f="1" mo="default"/>
  <a x="16 288 112 288" f="8" ma="15" mi="-15" ga="100000"/>
  <ln x="160 288 208 288" f="4" te="out"/>
  <x x="256 288 320 288" f="4" si="16" te="note"/>
</cir>`;

// [type, posts as [x, y] in post order]; comments name the posts as AGENT.md does
const EXPECTED: [string, [number, number][]][] = [
  ["Wire", [[16, 16], [64, 16]]],
  ["Ground", [[96, 16]]],                                    // one post, at point 1
  ["Resistor", [[128, 16], [192, 16]]],
  ["Capacitor", [[224, 16], [288, 16]]],
  ["Inductor", [[320, 16], [384, 16]]],
  ["Voltage", [[416, 64], [416, 16]]],                       // negative = point 1, positive = point 2
  ["Rail", [[480, 64]]],                                     // post at point 1
  ["Current", [[528, 16], [592, 16]]],
  ["Switch", [[624, 16], [688, 16]]],
  ["Pot", [[720, 16], [720, 112], [736, 64]]],               // end 1, end 2, wiper 16 px to the side
  ["Diode", [[16, 160], [80, 160]]],                         // anode, cathode
  ["LED", [[112, 160], [176, 160]]],                         // anode, cathode
  ["Transistor", [[208, 160], [256, 144], [256, 176]]],      // NPN: base, collector 16 px up, emitter 16 px down
  ["Transistor", [[304, 160], [352, 176], [352, 144]]],      // PNP: base, collector 16 px DOWN, emitter 16 px up
  ["Transistor", [[400, 160], [448, 176], [448, 144]]],      // NPN f=1: C/E flipped
  ["Mosfet", [[496, 160], [544, 176], [544, 144]]],          // n: gate, source 16 px down, drain 16 px up
  ["Mosfet", [[592, 160], [640, 176], [640, 144]]],          // p (f=1): same posts
  ["OpAmp", [[16, 272], [16, 304], [112, 288]]],             // inverting 16 px up, non-inverting 16 px down, output
  ["LabeledNode", [[160, 288]]],                             // post at point 1
  ["Text", []],                                              // not electrical
];

test("post order of every part in the cheat sheet", async ({ agentPage: page }) => {
  expect((await setCircuit(page, ALL)).ok).toBe(true);
  const list = await parts(page, { wires: true });
  expect(list.map((p) => [p.type, p.posts.map((q) => [q.x, q.y])])).toEqual(EXPECTED);
  // PNP and p-channel are told apart by pn / f, not by the type name
  const tr = list.filter((p) => p.type === "Transistor").map((p) => p.info[0]);
  expect(tr[0]).toMatch(/NPN/);
  expect(tr[1]).toMatch(/PNP/);
  const mos = list.filter((p) => p.type === "Mosfet").map((p) => p.info[0]);
  expect(mos[0]).toMatch(/^n-/);
  expect(mos[1]).toMatch(/^p-/);
});

// Each sub-circuit below depends on the pin order: wire a pin up wrongly and its number is far off.
const WIRED = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="64 304 64 176" f="0" wf="0" maxv="9"/>
  <g x="64 304 64 336" f="0"/>
  <a x="336 240 432 240" f="8" ma="15" mi="-15" ga="100000"/>
  <R x="336 256 288 256" f="0" wf="0" maxv="1"/>
  <w x="432 240 432 192" f="0"/>
  <w x="432 192 336 192" f="0"/>
  <w x="336 192 336 224" f="0"/>
  <R x="640 176 640 144" f="0" wf="0" maxv="5"/>
  <r x="640 176 640 240" f="0" r="1000"/>
  <d x="640 240 640 304" f="2" mo="default"/>
  <g x="640 304 640 336" f="0"/>
  <R x="752 96 752 64" f="0" wf="0" maxv="5"/>
  <r x="752 96 752 240" f="0" r="470000"/>
  <R x="848 96 848 64" f="0" wf="0" maxv="5"/>
  <r x="848 96 848 224" f="0" r="1000"/>
  <t x="752 240 848 240" f="0" pn="1" be="100" mo="default"/>
  <g x="848 256 848 288" f="0"/>
</cir>`;

test("sources, diode, op-amp and transistor work with the documented pins", async ({ agentPage: page }) => {
  expect((await setCircuit(page, WIRED)).ok).toBe(true);
  // 20 ms is plenty: there's nothing slow in these circuits
  const rec = await recordFromReset(page, [{ part: 0, post: 1 }, { part: 2, post: 2 }, "V(#9)", "I(#9)", "V(#12)", "V(#14)", { part: 15, post: 0 }], 0.02, { maxPoints: 0 });
  const last = (k: string) => rec.signals[k].stats.last;

  // voltage source: point 1 grounded, so the positive post (post 1) sits at +maxv
  expect(last('{"part":0,"post":1}')).toBeCloseTo(9, 6);
  // op-amp follower: 1 V into the non-inverting post, output fed back to the inverting post.
  // With the inputs swapped the feedback would be positive and the output would rail at ±15 V.
  expectNear(last('{"part":2,"post":2}'), 1, 1e-3, "op-amp follower output (V)");
  // diode, anode (point 1) towards the 5 V rail: forward biased, Vf ≈ 0.6–0.8 V, I = (5 - Vf)/1k
  const vf = last("V(#9)");
  expect(vf).toBeGreaterThan(0.5);
  expect(vf).toBeLessThan(0.85);
  expectNear(last("I(#9)"), (5 - vf) / 1000, 1e-3, "diode current (A)");
  // NPN, base through 470k, collector through 1k, emitter grounded: IC/IB ≈ β = 100.
  // ±10 %: the default model has no Early effect, so forward active gives β almost exactly;
  // with collector and emitter swapped, the reverse β of 1 would be off by 100×.
  const ib = last("V(#12)") / 470_000, ic = last("V(#14)") / 1000;
  expectNear(ic / ib, 100, 0.1, "transistor IC/IB");
  expect(last('{"part":15,"post":0}')).toBeGreaterThan(0.5);   // VBE: base-emitter forward biased (≈ 0.59 V at 9 µA)
});
