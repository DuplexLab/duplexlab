// Simulation and display settings: settings() / setSettings(values).
import { test, expect, setCircuit, expectNear } from "./fixtures";
import { DIVIDER } from "./circuits";

const settings = (page: any) => page.evaluate(() => (window as any).agent.settings());
const set = (page: any, v: object) => page.evaluate((v: object) => (window as any).agent.setSettings(v), v);
const cirAttrs = (page: any) => page.evaluate(() => {
  const x = (window as any).agent.getCircuit() as string;
  const head = x.slice(0, x.indexOf(">"));
  return Object.fromEntries([...head.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
});

test("time step: the circuit file and the number of steps recorded follow it", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  expect((await settings(page)).timeStep).toBe(5e-6);
  const s = await set(page, { timeStep: "2u" });
  expect(s.timeStep).toBe(2e-6);
  expect((await cirAttrs(page)).ts).toBe("0.000002");
  const rec = await page.evaluate(() => { const a = (window as any).agent; a.pause(); a.reset(); a.pause(); return a.record(["V(out)"], 0.001, { maxPoints: 0 }); });
  expectNear(rec.steps, 500, 0.01, "time steps in 1 ms at 2 µs");   // ±1 step at the ends
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
});

test("adjustable time step and its minimum, in either order", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  // the minimum only exists while adjustTimeStep is on; setSettings turns that on first
  const s = await set(page, { minTimeStep: "1n", adjustTimeStep: true });
  expect(s).toMatchObject({ adjustTimeStep: true, minTimeStep: 1e-9 });
  const a = await cirAttrs(page);
  expect(Number(a.f) & 64).toBe(64);
  expect(Number(a.mts)).toBe(1e-9);
});

test("sliders: simulation speed, current speed, power brightness", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  const s = await set(page, { speed: 100, currentSpeed: 80, powerBrightness: 20 });
  expect(s).toMatchObject({ speed: 100, currentSpeed: 80, powerBrightness: 20 });
  expectNear(s.stepsPerFrame, 0.1 * Math.exp((100 - 61) / 24), 0.001, "steps per frame at slider 100");   // CirSim.getIterCount
  const a = await cirAttrs(page);
  expect([a.cb, a.pb]).toEqual(["80", "20"]);
  const max = await set(page, { speed: 999 });
  expect(max.speedRange).toEqual([0, 259]);
  expect(max.speed).toBe(259);    // clamped like the slider
});

test("display options: the Options menu's check items, voltage range, solver", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  const s0 = await settings(page);
  expect(s0).toMatchObject({ showCurrent: true, showVoltage: true, showPower: false, smallGrid: false, voltageRange: 5, solver: "auto" });
  const grid0 = await page.evaluate(() => (window as any).__app.gridSize);
  const s = await set(page, { showCurrent: false, showPower: true, smallGrid: true, europeanResistors: true, voltageRange: 10, solver: "dense" });
  // power and voltage colors exclude each other, as in the menu
  expect(s).toMatchObject({ showCurrent: false, showPower: true, showVoltage: false, smallGrid: true, europeanResistors: true, voltageRange: 10, solver: "dense" });
  const app = await page.evaluate(() => { const a = (window as any).__app; return { dots: a.menus.dotsCheckItem.getState(), grid: a.gridSize, solver: a.sim.solverType, power: a.ui.powerBar.enabled }; });
  expect(app.dots).toBe(false);
  expect(app.grid).toBe(grid0 / 2);       // small grid halves the grid
  expect(app.solver).toBe(1);
  const a = await cirAttrs(page);
  expect(a.vr).toBe("10");
  expect(Number(a.f) & (1 | 2 | 4 | 8)).toBe(2 | 4 | 8);   // no dots, small grid, no volts, power
  await set(page, { showVoltage: true });
  expect(await settings(page)).toMatchObject({ showVoltage: true, showPower: false });
});

test("one undo restores the settings stored in the circuit; unknown keys throw", async ({ agentPage: page }) => {
  expect((await setCircuit(page, DIVIDER, "divider")).ok).toBe(true);
  await set(page, { timeStep: 1e-6, voltageRange: 20 });
  await page.evaluate(() => (window as any).__app.undoManager.doUndo());
  await page.waitForFunction(() => (window as any).agent.settings().timeStep === 5e-6);
  expect((await settings(page)).voltageRange).toBe(5);
  const e = await page.evaluate(() => { try { (window as any).agent.setSettings({ warp: 9 }); } catch (e: any) { return e.message; } });
  expect(e).toContain("unknown setting 'warp'");
  const e2 = await page.evaluate(() => { try { (window as any).agent.setSettings({ timeStep: -1 }); } catch (e: any) { return e.message; } });
  expect(e2).toContain("must be > 0");
});
