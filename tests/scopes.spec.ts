// Scopes: list, add (part, labeled node, existing scope, undocked), settings, menu commands, and
// reading back what a scope shows.
import type { Page } from "@playwright/test";
import { test, expect, setCircuit, nextFrame, risingCrossings, expectNear } from "./fixtures";
import { DIVIDER } from "./circuits";

// the divider driven by a 4 V, 1 kHz sine: out swings ±2 V, the resistors carry ±2 mA
const SINE = DIVIDER.replace('wf="0" maxv="5"', 'wf="1" fr="1000" maxv="4"');

const A = (page: Page, f: string, ...args: unknown[]) =>
  page.evaluate(([f, args]) => (window as any).agent[f as string](...(args as unknown[])), [f, args] as const);
const err = (page: Page, code: string) =>
  page.evaluate((c) => { const agent = (window as any).agent; try { eval(c); return null; } catch (e: any) { return e.message as string; } }, code);

/** "P-P=4 V", "1.412 Vrms", "998.89 Hz", "2 mA" -> number */
function readout(t: string): number {
  const m = t.match(/(-?[\d.]+)\s*([pnµumkM]?)/)!;
  return Number(m[1]) * ({ p: 1e-12, n: 1e-9, µ: 1e-6, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6 } as Record<string, number>)[m[2]] || Number(m[1]);
}

/** Runs `seconds` of simulated time from t = 0 at full speed, so every scope has filled up. */
async function runFor(page: Page, seconds: number) {
  await page.evaluate((s) => {
    const a = (window as any).agent;
    (window as any).__app.ui.speedBar.setValue(260);
    a.pause(); a.reset(); a.pause();
    return a.record(["net 0"], s, { maxPoints: 0 });
  }, seconds);
  await nextFrame(page);
}

test("a scope on a labeled node: timePerDiv and readouts; readScope's data and texts, measured", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider", { fit: true })).ok).toBe(true);
  const s = await A(page, "addScope", "out", { frequency: true, rms: true, peakToPeak: true, timePerDiv: "0.5m" });
  expect(s).toMatchObject({ index: 0, scopes: 1, docked: true, title: "out", timePerDiv: 0.0005 });
  expect(s.plots[0]).toMatchObject({ plot: 0, part: 5, label: "out", quantity: "voltage", units: "V" });
  expect(s.readouts).toMatchObject({ frequency: true, rms: true, peakToPeak: true, peak: true, dutyCycle: false });
  expect(await A(page, "status")).toMatchObject({ unseenChanges: 0 });

  await runFor(page, 0.03);
  const r = await A(page, "readScope", 0, { maxPoints: 100000 });
  const v = r.plots[0];
  const dt = 5e-6 * r.speed;                       // one pixel column: time step × speed
  expect(v.t.length).toBe(v.stats.columns);         // maxPoints above the column count: every column
  expectNear(v.stats.seconds, v.stats.columns * dt, 1e-9, "time shown");
  expectNear(v.stats.max, 2, 0.01, "max of V(out)");      // a column holds the extremes of 4 steps: within 0.1 % of the crest
  expectNear(v.stats.min, -2, 0.01, "min of V(out)");
  // frequency from the column maxima's rising zero crossings: ~10 periods on screen, 50 columns each
  const c = risingCrossings(v.t, v.max, 0);
  expectNear((c.length - 1) / (c[c.length - 1] - c[0]), 1000, 0.01, "frequency from readScope data");
  // the texts the scope draws, as the human reads them
  const hz = r.texts.find((t: string) => t.endsWith("Hz"));     // the scope's own estimate, e.g. "998.89 Hz"
  expectNear(readout(hz), 1000, 0.01, "frequency readout");
  expect(r.texts).toContain("out");
  expectNear(readout(r.texts.find((t: string) => t.endsWith("Vrms"))), 2 / Math.SQRT2, 0.01, "RMS readout");
  expectNear(readout(r.texts.find((t: string) => t.startsWith("P-P="))), 4, 0.01, "P-P readout");
});

test("setScope: what is plotted, manual scale per channel, trigger, label", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider", { fit: true })).ok).toBe(true);
  await A(page, "addScope", 1);
  const s = await A(page, "setScope", 0, { voltage: false, current: true, power: true, label: "R1", timePerDiv: "0.5m" });
  expect(s.plots.map((p: any) => p.quantity)).toEqual(["current", "power"]);
  expect(s.plots.map((p: any) => p.units)).toEqual(["A", "W"]);
  expect(s.label).toBe("R1");
  expect(s.speed).toBe(4);       // 0.5 ms/div at 5 µs: 20 µs a column, the 30 ms run fills the screen

  await runFor(page, 0.03);
  const r = await A(page, "readScope", 0, { maxPoints: 0 });
  expectNear(r.plots[0].stats.max, 0.002, 0.01, "peak current through R1");         // 4 V / 2 kΩ
  expectNear(r.plots[1].stats.max, 0.002 ** 2 * 1000, 0.02, "peak power in R1");    // I²R; the crest is squared, so twice the tolerance
  expectNear(r.plots[1].stats.mean, 0.002 ** 2 * 1000 / 2, 0.03, "mean power in R1"); // half the peak for a sine
  expect(r.texts).toContain("R1");

  const m = await A(page, "setScope", 0, { channels: [{ plot: 0, scale: "1m", position: 50 }], divisions: 6 });
  expect(m).toMatchObject({ scaleMode: "manual", divisions: 6 });
  expect(m.plots[0]).toMatchObject({ scale: 0.001, position: 50 });
  await nextFrame(page);
  expect((await A(page, "readScope", 0, { maxPoints: 0 })).plots[0].unitsPerDiv).toBe(0.001);
  expect((await A(page, "setScope", 0, { scaleMode: "max" })).scaleMode).toBe("max");

  const t = await A(page, "setScope", 0, { trigger: { mode: "normal", edge: "falling", level: "1m", source: 0 } });
  expect(t.trigger).toEqual({ mode: "normal", edge: "falling", level: 0.001, source: 0 });
  const sp = await A(page, "setScope", 0, { speed: 16 });
  expect(sp).toMatchObject({ speed: 16, timePerDiv: 0.002 });   // 5 µs × 16 per pixel; grid steps of 1-2-5 × ≥ 20 px
});

test("add to an existing scope, X/Y plot, combine, stack, remove a plot, remove a scope", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider", { fit: true })).ok).toBe(true);
  await A(page, "addScope", 0);
  const s = await A(page, "addScope", "out", { to: 0 });
  expect(s.scopes).toBe(1);
  const parts = (x: any) => x.plots.map((p: any) => [p.part, p.quantity]);
  expect(parts(s)).toEqual([[0, "voltage"], [0, "current"], [5, "voltage"], [5, "current"]]);
  // current off hides the current plots but keeps them
  const h = await A(page, "setScope", 0, { current: false });
  expect(parts(h)).toEqual([[0, "voltage"], [5, "voltage"]]);
  expect(h.hiddenPlots.map((p: any) => [p.part, p.quantity])).toEqual([[0, "current"], [5, "current"]]);
  await A(page, "setScope", 0, { current: true });
  // X/Y: the output against the source voltage
  const xy = await A(page, "setScope", 0, { xy: "xy", xyX: 0, xyY: 2 });
  expect(xy).toMatchObject({ xy: "xy", xyX: 0, xyY: 2 });
  expect((await A(page, "setScope", 0, { xy: false })).xy).toBeNull();

  let list = await A(page, "scopeAction", 0, "removePlot", 3);
  expect(parts(list[0])).toEqual([[0, "voltage"], [0, "current"], [5, "voltage"]]);

  await A(page, "addScope", 1);
  await A(page, "addScope", 2);
  list = await A(page, "scopes");
  expect(list.map((x: any) => x.column)).toEqual([0, 1, 2]);
  list = await A(page, "scopeAction", 2, "stack");             // onto the scope before it
  expect(list.map((x: any) => x.column)).toEqual([0, 1, 1]);
  list = await A(page, "scopeAction", 1, "remove");
  expect(list.map((x: any) => x.plots[0].part)).toEqual([0, 2]);
  list = await A(page, "scopeAction", 1, "combine");           // into the scope before it
  expect(list).toHaveLength(1);
  expect(parts(list[0])).toEqual([[0, "voltage"], [0, "current"], [5, "voltage"], [2, "voltage"], [2, "current"]]);
  list = await A(page, "scopeAction", "separateAll");          // a part's voltage and current stay together
  expect(list.map((x: any) => x.plots.map((p: any) => p.part))).toEqual([[0, 0], [5, 5], [2, 2]]);
  expect(await A(page, "status")).toMatchObject({ unseenChanges: 0 });
});

test("undocked scopes: add, undock, dock, remove; clearScopes takes them too", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider", { fit: true })).ok).toBe(true);
  const types = async () => (await A(page, "parts")).map((p: any) => p.type);
  const f = await A(page, "addScope", 1, { floating: true });
  expect(f).toMatchObject({ index: 0, docked: false, part: 6 });   // a new part after the 6 there were
  expect(await types()).toContain("Scope");
  expect(await A(page, "status")).toMatchObject({ unseenChanges: 0 });

  let list = await A(page, "scopeAction", 0, "dock");
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ docked: true });
  expect(await types()).not.toContain("Scope");
  list = await A(page, "scopeAction", 0, "undock");
  expect(list[0]).toMatchObject({ docked: false });
  expect(list[0].plots[0].part).toBe(1);
  list = await A(page, "removeScope", 0);
  expect(list).toEqual([]);
  expect(await types()).not.toContain("Scope");

  await A(page, "addScope", 1, { floating: true });
  await A(page, "addScope", 2);
  expect(await A(page, "scopes")).toHaveLength(2);
  await A(page, "clearScopes");
  expect(await A(page, "scopes")).toEqual([]);
  expect(await types()).not.toContain("Scope");
  expect(await A(page, "status")).toMatchObject({ unseenChanges: 0 });
});

test("one undo takes back an added scope and a scope setting", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider", { fit: true })).ok).toBe(true);
  await A(page, "addScope", 1);
  await A(page, "setScope", 0, { frequency: true });
  await page.evaluate(() => (window as any).__app.undoManager.doUndo());
  await page.waitForFunction(() => (window as any).agent.scopes()[0]?.readouts.frequency === false);
  await page.evaluate(() => (window as any).__app.undoManager.doUndo());
  await page.waitForFunction(() => (window as any).agent.scopes().length === 0);
});

test("bad scope calls throw with a useful message", async ({ agentPage: page }) => {
  expect((await setCircuit(page, SINE, "1 kHz divider")).ok).toBe(true);
  expect(await err(page, "agent.readScope(0)")).toContain("there are no scopes");
  expect(await err(page, "agent.addScope('nowhere')")).toContain("no labeled node 'nowhere'");
  expect(await err(page, "agent.addScope(1, {to: 3})")).toContain("no scope 3");
  await A(page, "addScope", 1);
  expect(await err(page, "agent.setScope(0, {zoom: 2})")).toContain("unknown scope setting(s) zoom");
  expect(await err(page, "agent.setScope(0, {trigger: {mode: 'sometimes'}})")).toContain("trigger.mode");
  expect(await err(page, "agent.scopeAction(0, 'explode')")).toContain("scope action: one of");
  expect(await err(page, "agent.setScope(0, {channels: [{plot: 7, scale: 1}]})")).toContain("no plot 7");
});
