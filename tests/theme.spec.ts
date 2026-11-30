// Colors of the agent's overlays in CircuitJS's light and dark UI themes and on both canvas
// backgrounds, measured as WCAG contrast ratios (4.5:1 for text, 3:1 for a mark against what it
// sits on). The note box is HTML and follows the UI theme; the id/net tags are drawn on the
// circuit canvas and follow the canvas background (black, or white with White Background).
import type { Page } from "@playwright/test";
import { test, expect, nextFrame } from "./fixtures";

type RGB = [number, number, number];

const luminance = ([r, g, b]: RGB) => {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: RGB, b: RGB) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

/** The agent page with the UI theme forced by `?theme=`. */
async function open(page: Page, theme: "light" | "dark") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`index.html?startCircuit=lrc.txt&theme=${theme}`);
  await page.waitForFunction(() => (window as any).agent && (window as any).__app, null, { timeout: 30_000 });
  await page.evaluate(() => (window as any).agent.ready);
  await nextFrame(page);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(theme);
  return errors;
}

/** Computed colors of the visible note box, and the color the screenshot PNG has inside it. */
function noteColors(page: Page) {
  return page.evaluate(async () => {
    const rgb = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const note = [...document.querySelectorAll("div")].find((d) => (d as any)._body && d.style.display !== "none")!;
    const cs = getComputedStyle(note);
    // a pixel just inside the bottom-left corner (padding, no text) of agent.screenshot()
    const shot = (window as any).agent.screenshot();
    const img = new Image();
    img.src = "data:image/png;base64," + shot.data;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const r = (window as any).__app.ui.cv.getBoundingClientRect(), n = note.getBoundingClientRect();
    const k = img.width / r.width;
    const px = g.getImageData(Math.round((n.left - r.left + 4) * k), Math.round((n.bottom - r.top - 4) * k), 1, 1).data;
    return {
      bg: rgb(cs.backgroundColor), text: rgb(cs.color), border: rgb(cs.borderTopColor),
      bgAlpha: cs.backgroundColor.startsWith("rgba") ? Number(cs.backgroundColor.match(/[\d.]+/g)![3]) : 1,
      shotBg: [px[0], px[1], px[2]],
    };
  }) as Promise<{ bg: RGB; text: RGB; border: RGB; bgAlpha: number; shotBg: RGB }>;
}

for (const theme of ["light", "dark"] as const) {
  test(`note box text is readable in the ${theme} UI theme, and the screenshot matches it`, async ({ page }) => {
    const errors = await open(page, theme);
    await page.evaluate(() => (window as any).agent.say("The capacitor and inductor ring at about 41 Hz."));
    await nextFrame(page);
    const c = await noteColors(page);
    const text = contrast(c.text, c.bg), border = contrast(c.border, c.bg);
    test.info().annotations.push({ type: "measured", description: `${theme}: text ${text.toFixed(2)}:1, border ${border.toFixed(2)}:1, bg rgb(${c.bg}), screenshot rgb(${c.shotBg})` });
    expect(c.bgAlpha).toBe(1);
    expect(text).toBeGreaterThanOrEqual(4.5);
    expect(border).toBeGreaterThanOrEqual(3);
    // it follows the theme: a light box in the light theme, a dark one in the dark theme
    if (theme === "light") expect(luminance(c.bg)).toBeGreaterThan(0.5);
    else expect(luminance(c.bg)).toBeLessThan(0.1);
    // screenshot() paints the box in the same color as the screen (±2 per channel for rounding)
    for (let i = 0; i < 3; i++) expect(Math.abs(c.shotBg[i] - c.bg[i])).toBeLessThanOrEqual(2);
    expect(errors).toEqual([]);
  });
}

/** Fill and text color of the first part's #id tag and the first post's net tag, read from the
 *  overlay canvas's pixels, and the canvas background. */
function tagColors(page: Page) {
  return page.evaluate(() => {
    const app = (window as any).__app, agent = (window as any).agent;
    const cv = app.ui.cv as HTMLCanvasElement;
    const overlay = [...document.querySelectorAll("canvas")].find((c) => c !== cv && c.style.pointerEvents === "none" && c.style.display !== "none")!;
    const dpr = overlay.width / overlay.getBoundingClientRect().width;
    const g = overlay.getContext("2d")!;
    const T = app.transform, sx = (x: number) => x * T[0] + T[4], sy = (y: number) => y * T[3] + T[5];
    const m = document.createElement("canvas").getContext("2d")!;
    m.font = "bold 12px monospace";
    // the two most common opaque colors in a tag's box: its fill, then its text
    const read = (text: string, x: number, y: number) => {
      const w = m.measureText(text).width + 6;
      const d = g.getImageData(Math.round((x - w / 2 + 1) * dpr), Math.round((y - 7) * dpr), Math.floor((w - 2) * dpr), Math.floor(14 * dpr)).data;
      const count = new Map<string, number>();
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) { const k = `${d[i]},${d[i + 1]},${d[i + 2]}`; count.set(k, (count.get(k) ?? 0) + 1); }
      const top = [...count].sort((a, b) => b[1] - a[1]).map(([k]) => k.split(",").map(Number));
      return { fill: top[0], text: top[1] };
    };
    const parts = agent.parts();
    const p = parts.find((q: any) => q.type !== "WireElm")!;
    const id = read("#" + p.id, sx((p.x + p.x2) / 2), sy((p.y + p.y2) / 2) + 18);
    const post = p.posts[0];
    const net = read("n" + post.net, sx(post.x) + 14, sy(post.y) - 12);
    const bg = getComputedStyle(cv).backgroundColor.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    return { id, net, bg };
  }) as Promise<{ id: { fill: RGB; text: RGB }; net: { fill: RGB; text: RGB }; bg: RGB }>;
}

test("id and net tags contrast with the canvas background, whichever it is, in either UI theme", async ({ page }) => {
  const seen: Record<string, Awaited<ReturnType<typeof tagColors>>> = {};
  for (const theme of ["light", "dark"] as const) {
    const errors = await open(page, theme);
    for (const white of [false, true]) {
      await page.evaluate((w) => { const a = (window as any).agent; a.setSettings({ whiteBackground: w }); a.showLabels(true, { nets: true }); }, white);
      await nextFrame(page, 3);
      const c = await tagColors(page);
      expect(luminance(c.bg)).toBe(white ? 1 : 0);
      const r = {
        idText: contrast(c.id.text, c.id.fill), idFill: contrast(c.id.fill, c.bg),
        netText: contrast(c.net.text, c.net.fill), netFill: contrast(c.net.fill, c.bg),
      };
      const canvas = white ? "white" : "dark";
      test.info().annotations.push({ type: "measured", description: `${theme} UI, ${canvas} canvas: id fill rgb(${c.id.fill}) ${r.idFill.toFixed(2)}:1 vs canvas, text ${r.idText.toFixed(2)}:1; net fill rgb(${c.net.fill}) ${r.netFill.toFixed(2)}:1 vs canvas, text ${r.netText.toFixed(2)}:1` });
      expect(r.idText).toBeGreaterThanOrEqual(4.5);
      expect(r.netText).toBeGreaterThanOrEqual(4.5);
      expect(r.idFill).toBeGreaterThanOrEqual(3);
      expect(r.netFill).toBeGreaterThanOrEqual(3);
      seen[`${theme}/${canvas}`] = c;
    }
    expect(errors).toEqual([]);
  }
  // the colors depend on the canvas background...
  expect(seen["light/white"].id.fill).not.toEqual(seen["light/dark"].id.fill);
  expect(seen["light/white"].net.fill).not.toEqual(seen["light/dark"].net.fill);
  // ...and not on the UI theme
  expect(seen["dark/dark"]).toEqual(seen["light/dark"]);
  expect(seen["dark/white"]).toEqual(seen["light/white"]);
});
