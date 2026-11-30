// Part properties through the edit-dialog fields: properties(id) / setProperties(id, values).
import { test, expect, setCircuit, dump, recordFromReset, frequency, expectNear } from "./fixtures";
import { DIVIDER, DIVIDER_VALUES } from "./circuits";

type Field = { index: number; name: string; kind: string; value: unknown; options?: string[] };
type Props = { id: number; type: string; fields: Field[] };
const field = (p: Props, name: string) => p.fields.find((f) => f.name === name);

test("a DC source becomes a 1 kHz sine: waveform, amplitude and frequency, measured; one undo restores it", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider", { fit: true })).ok).toBe(true);
  const before = await dump(page);
  const p0: Props = await page.evaluate(() => (window as any).agent.properties(0));
  expect(p0.type).toBe("Voltage");
  expect(field(p0, "Voltage")).toMatchObject({ kind: "number", value: 5 });
  expect(field(p0, "Waveform")).toMatchObject({ kind: "choice", value: "D/C" });
  expect(field(p0, "Waveform")!.options).toContain("A/C");
  expect(field(p0, "Frequency (Hz)")).toBeUndefined();     // only there for AC waveforms

  // the waveform first: it brings the frequency field; "Frequency" matches "Frequency (Hz)"; SI prefixes
  const p1: Props = await page.evaluate(() => (window as any).agent.setProperties(0, { Waveform: "A/C", "Max Voltage": 4, Frequency: "1k" }, "1 kHz sine"));
  expect(field(p1, "Waveform")!.value).toBe("A/C");
  expect(field(p1, "Max Voltage")!.value).toBe(4);
  expect(field(p1, "Frequency (Hz)")!.value).toBe(1000);
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
  expect(await page.evaluate(() => (window as any).agent.activity(1)[0])).toMatchObject({ who: "agent", what: "1 kHz sine" });

  // 5 ms at 5 µs steps; the divider halves the 4 V amplitude
  const rec = await recordFromReset(page, ["V(out)"], 0.005, { maxPoints: 100000 });
  const { t, v } = rec.signals["V(out)"];
  expectNear(frequency(t, v), 1000, 0.005, "frequency of V(out)");   // zero crossings of a sampled sine, 200 samples a period
  expectNear(Math.max(...v), (4 * DIVIDER_VALUES.R2) / (DIVIDER_VALUES.R1 + DIVIDER_VALUES.R2), 0.002, "peak of V(out)");   // samples land within 0.1 % of the crest

  await page.evaluate(() => (window as any).__app.undoManager.doUndo());
  await page.waitForFunction(() => (window as any).agent.properties(0).fields[1].value === "D/C");
  expect(await dump(page)).toBe(before);
});

test("a resistor value with SI prefixes changes the divider ratio", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  const p: Props = await page.evaluate(() => (window as any).agent.setProperties(1, { resistance: "2k2" }));
  expect(p.fields[0]).toMatchObject({ name: "Resistance (ohms)", value: 2200 });
  const rec = await recordFromReset(page, ["V(out)"], 0.001, { maxPoints: 0 });
  expectNear(rec.signals["V(out)"].stats.mean, DIVIDER_VALUES.V * 1000 / (2200 + 1000), 0.001, "V(out) with R1 = 2.2 kΩ");   // DC, exact
});

test("checkboxes, field indices and Other Options", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  const p: Props = await page.evaluate(() => (window as any).agent.setProperties(0, { "show voltage": true, 2: 1.5 }));
  expect(field(p, "Show Voltage")!.value).toBe(true);
  expect(field(p, "DC Offset (V)")!.value).toBe(1.5);
  expect(await page.evaluate(() => (window as any).agent.getCircuit())).toMatch(/<v [^>]*bias="1.5"/);

  const o = await page.evaluate(() => (window as any).agent.properties("options"));
  expect(o.target).toBe("options");
  expect(o.fields.map((f: Field) => f.name)).toEqual(expect.arrayContaining(["Time step size (s)", "Range for voltage color (V)", "Matrix Solver"]));
  await page.evaluate(() => (window as any).agent.setProperties("options", { "Time step size": "2u", "Matrix Solver": 2 }));
  const s = await page.evaluate(() => ({ ts: (window as any).agent.status().maxTimeStep, solver: (window as any).__app.sim.solverType }));
  expect(s).toEqual({ ts: 2e-6, solver: 2 });
});

test("bad names and values throw and leave the part alone", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  const before = await dump(page);
  const err = (f: string) => page.evaluate((f) => { try { eval(f); return null; } catch (e: any) { return e.message; } }, f);
  expect(await err("agent.setProperties(1, {colour: 3})")).toContain("no field 'colour'. Fields: 0 \"Resistance (ohms)\"");
  expect(await err("agent.setProperties(0, {'internal resistance': -5})")).toContain("must be >= 0");
  expect(await err("agent.setProperties(1, {resistance: 'lots'})")).toContain("not a number");
  expect(await err("agent.setProperties(0, {Waveform: 'Banana'})")).toContain("no choice \"Banana\"");
  expect(await err("agent.setProperties('options', {'Change Language': 3})")).toContain("reloads the page");
  expect(await err("agent.properties(42)")).toContain("no part with id 42");
  expect(await dump(page)).toBe(before);
});

test("a value the part ignores without an error is reported", async ({ agentPage: page }) => {
  // GyratorElm keeps its gyration resistance when given a value <= 0, and says nothing
  const gyrator = `<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <Gyrator x="304 160 416 160" f="0" r="1000" wi="32"/>
</cir>`;
  expect((await setCircuit(page, gyrator, "gyrator")).ok).toBe(true);
  const e = await page.evaluate(() => { try { (window as any).agent.setProperties(0, { 0: -1 }); } catch (e: any) { return e.message; } });
  expect(e).toContain("-1 was not accepted; it is still 1000");
  const p = await page.evaluate(() => (window as any).agent.setProperties(0, { 0: "2k" }));
  expect(p.fields[0].value).toBe(2000);
});
