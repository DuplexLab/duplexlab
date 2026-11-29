// Shared editing: agent edits are undoable, human edits show up for the agent, bad input
// doesn't destroy the circuit, and an agent edit doesn't look like a human one (t2, t3, t5).
import type { Page } from "@playwright/test";
import { test, expect, setCircuit, parts, dump, nextFrame } from "./fixtures";
import { CE_AMP, RC_CLASSIC } from "./circuits";

const undoDepth = (page: Page) => page.evaluate(() => (window as any).__app.undoManager.undoStack.length as number);
const elmCount = (page: Page) => page.evaluate(() => (window as any).__app.elmList.length as number);

/** Screen position of the middle of part `id`, for mouse actions. */
async function partCenter(page: Page, id: number) {
  return page.evaluate((id) => {
    const app = (window as any).__app, ce = app.elmList[id], T = app.transform;
    const r = app.ui.cv.getBoundingClientRect();
    return { x: r.left + ((ce.x + ce.x2) / 2) * T[0] + T[4], y: r.top + ((ce.y + ce.y2) / 2) * T[3] + T[5] };
  }, id);
}

test("one Ctrl+Z undoes an agent edit", async ({ agentPage: page }) => {
  const before = await dump(page);
  const n0 = await elmCount(page), u0 = await undoDepth(page);
  expect((await setCircuit(page, RC_CLASSIC, "RC low-pass")).ok).toBe(true);
  expect(await undoDepth(page)).toBe(u0 + 1);          // exactly one undo step per setCircuit
  expect(await dump(page)).not.toBe(before);

  await page.keyboard.press("ControlOrMeta+z");
  await nextFrame(page);
  expect(await elmCount(page)).toBe(n0);
  expect(await dump(page)).toBe(before);
  expect(await undoDepth(page)).toBe(u0);
});

test("a human delete (hover + Delete key) shows up in changes() and activity()", async ({ agentPage: page }) => {
  expect((await setCircuit(page, RC_CLASSIC, "built RC low-pass")).ok).toBe(true);
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
  const resistor = (await parts(page)).find((p) => p.id === 1)!;
  expect(resistor.type).toBe("Resistor");
  const n0 = await elmCount(page);

  // the human: hover over the resistor and press Delete (CircuitJS deletes the part under the mouse)
  const c = await partCenter(page, 1);
  await page.mouse.move(c.x, c.y);
  await expect.poll(() => page.evaluate(() => (window as any).__app.mouse.mouseElm?.getClassName())).toBe("ResistorElm");
  await page.keyboard.press("Delete");
  await expect.poll(() => elmCount(page)).toBe(n0 - 1);

  const st = await page.evaluate(() => (window as any).agent.status());
  expect(st.unseenChanges).toBe(1);
  const ch = await page.evaluate(() => (window as any).agent.changes());
  expect(ch.added).toEqual([]);
  expect(ch.removed).toHaveLength(1);
  expect(ch.removed[0]).toMatch(/^<r x="96 176 256 176" f="0" r="1000"\/>$/);
  // changes() moves the baseline: asking again reports nothing new
  expect(await page.evaluate(() => (window as any).agent.changes())).toEqual({ added: [], removed: [] });

  // the watcher logs human edits about once a second
  await expect.poll(() => page.evaluate(() => (window as any).agent.activity(5).map((a: any) => a.who)), { timeout: 5_000 }).toContain("human");
});

test("unreadable input to setCircuit leaves the circuit unchanged", async ({ agentPage: page }) => {
  expect((await setCircuit(page, RC_CLASSIC, "RC low-pass")).ok).toBe(true);
  const before = await dump(page), n0 = await elmCount(page);
  const r = await page.evaluate(() => (window as any).agent.setCircuit("this is not a circuit"));
  expect(r.ok).toBe(false);
  expect(r.error).toBeTruthy();
  expect(r.parts).toBe(n0);
  expect(await dump(page)).toBe(before);
  // the failed attempt leaves no undo step of its own: one Ctrl+Z still goes back past the RC edit
  await page.keyboard.press("ControlOrMeta+z");
  await nextFrame(page);
  expect(await dump(page)).not.toBe(before);
  expect((await parts(page)).map((p) => p.type)).toContain("Inductor");   // the LRC start circuit
  // empty text is a usage error
  await expect(page.evaluate(() => (window as any).agent.setCircuit("  "))).rejects.toThrow(/needs circuit text/);
});

test("no spurious unseen changes after an agent edit", async ({ agentPage: page }) => {
  // CE_AMP has a text part, which resizes itself on its first draw and so changes the dump
  expect((await setCircuit(page, CE_AMP, "CE amp", { fit: true })).ok).toBe(true);
  await nextFrame(page, 5);
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
  expect(await page.evaluate(() => (window as any).agent.changes())).toEqual({ added: [], removed: [] });
  // the human-edit watcher runs about once a second; give it two chances to (wrongly) fire
  await page.waitForTimeout(2_200);
  const who = await page.evaluate(() => (window as any).agent.activity(10).map((a: any) => a.who));
  expect(who).not.toContain("human");
  expect(await page.evaluate(() => (window as any).agent.status().unseenChanges)).toBe(0);
});
