// The MCP tools: each one forwards to a window.agent method in the page (see AGENT.md).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Link } from "./web.js";
import { VERSION } from "./web.js";

const INSTRUCTIONS = `DuplexLab is a live CircuitJS circuit simulator shared with a human, who edits the same circuit in a browser tab with the mouse while you use these tools.
Working loop: status (and changes) to see what the human did, get_circuit / parts to read, set_circuit to edit (always edit the latest XML, or you silently undo the human's edits), probe / record to measure, screenshot to look, highlight and say to show the human what you mean.
Part ids are positions in the parts list; they shift when parts are added or deleted, so re-read them after every edit.`;

const signal = z.union([
  z.string().describe("'V(label)' voltage at a labeled node, 'V(#4)' voltage across part 4, 'I(#4)' current through part 4, 'net 3' voltage of net 3"),
  z.object({ x: z.number(), y: z.number() }).describe("voltage at a grid point"),
  z.object({
    part: z.number().int().describe("part id"),
    post: z.number().int().optional().describe("post index: the voltage at that post"),
    what: z.enum(["voltage", "current"]).optional().describe("without post: voltage across the part (default) or current through it"),
  }),
]);

const json = (x: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(x, null, 1) }] });
const text = (s: string): CallToolResult => ({ content: [{ type: "text", text: s }] });

export function createMcpServer(link: Link): McpServer {
  const server = new McpServer({ name: "duplexlab", version: VERSION }, { instructions: INSTRUCTIONS });

  // every tool: forward to the page, turn failures into tool errors the agent can read
  const tool = <S extends z.ZodRawShape>(name: string, title: string, description: string, shape: S,
    run: (a: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>, readOnly = false) =>
    server.registerTool(name, { title, description, inputSchema: shape, annotations: { readOnlyHint: readOnly, openWorldHint: false } },
      (async (a: any) => {
        try { return await run(a); }
        catch (e: any) { return { isError: true, content: [{ type: "text", text: e?.message ?? String(e) }] }; }
      }) as any);

  tool("status", "Simulator status",
    "Simulated time, whether it runs, the error message if the simulation failed (e.g. \"Convergence failed!\"), part count, and unseenChanges: how many circuit lines the human changed since you last read the circuit (null until your first get_circuit, parts or changes). Call it first in every turn.",
    {}, async () => json(await link.call("status")), true);

  tool("get_circuit", "Read the circuit XML",
    "The whole circuit as CircuitJS XML, with simulation state. Edit this text and pass it to set_circuit. Marks the circuit as seen (resets unseenChanges).",
    {}, async () => text(String(await link.call("getCircuit"))), true);

  tool("changes", "What the human changed",
    "The circuit lines the human added and removed since you last looked ({added, removed}); a changed value shows up as one removed and one added line. Marks the circuit as seen.",
    {}, async () => json(await link.call("changes")), true);

  tool("set_circuit", "Replace the circuit",
    `Replaces the whole circuit with the given XML (the classic Falstad text format works too), keeping the view. One Ctrl+Z undoes it for the human. If nothing could be read, the circuit is left unchanged and ok is false.
Rules: start from the latest get_circuit text, or you undo the human's edits. Coordinates on a 16-pixel grid; every part has x="x1 y1 x2 y2". Parts connect only where their posts land on the same point, and posts connect only at wire *ends*: a post in the middle of a wire is NOT connected to it, so split the wire there. Crossing wires don't connect. Every circuit needs a ground <g>. Check the nets with parts afterwards.
Example (9 V source, 1 kΩ, 1 µF, labeled node "out"):
<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="96 304 96 176" f="0" wf="0" maxv="9"/>
  <r x="96 176 256 176" f="0" r="1000"/>
  <c x="256 176 256 304" f="0" c="1e-6"/>
  <w x="96 304 256 304" f="0"/>
  <g x="256 304 256 336" f="0"/>
  <ln x="256 176 320 176" f="4" te="out"/>
</cir>
Units are SI without prefixes: r in ohms, c in farads, l in henries, ts (time step) in seconds. AGENT.md has the part cheat sheet with pin order.`,
    {
      xml: z.string().min(1).describe("the complete circuit: <cir ...>...</cir> XML or classic Falstad text"),
      note: z.string().optional().describe("a short note of what you changed, for the activity log"),
      fit: z.boolean().optional().describe("re-center and zoom the view on the circuit (default false: keep the human's view)"),
    },
    async (a) => json(await link.call("setCircuit", [a.xml, a.note, { fit: a.fit ?? false }])));

  tool("parts", "List the parts",
    "The live parts list: per part its id, type, coordinates, posts (x, y, net number, voltage), current, voltage difference and the info text CircuitJS shows on hover (e.g. a transistor's \"cutoff\" / \"fwd active\"). Wires are left out unless wires is true. Use it to check that the nets came out as intended. Values in volts and amperes.",
    { wires: z.boolean().optional().describe("include wires (default false)") },
    async (a) => json(await link.call("parts", [{ wires: a.wires ?? false }])), true);

  tool("probe", "Measure now",
    "A value at this moment. target: a part id (number) gives the full part info; a label name (\"out\") gives the voltage at that labeled node; \"net 3\" the voltage of net 3; {x, y} the voltage at that grid point. Volts. For behavior over time use record.",
    { target: z.union([z.number().int(), z.string(), z.object({ x: z.number(), y: z.number() })]).describe("part id, label name, 'net N' or {x, y}") },
    async (a) => json(await link.call("probe", [a.target])), true);

  tool("record", "Record signals over simulated time",
    `Runs the simulation and records signals over *simulated* time, then returns per signal the stats (min, max, mean, pp, rms, first, last, freq in Hz from interpolated crossings of the mean: accurate, no need to recount) and up to maxPoints samples {t, v} (t in seconds from the start of the recording). Runs at full speed whatever the speed slider says (about a second for 20,000 time steps). Starts the simulation if paused and pauses it again afterwards.
Example: signals ["V(out)", "I(#2)"], seconds 0.02, settle 0.1 skips the first 100 ms (start-up transients) and records 20 ms.
Simulated time is not real time: 20 ms at a 1 µs time step is 20000 steps and can take seconds. Browsers slow down background tabs, so the DuplexLab tab should be visible.`,
    {
      signals: z.array(signal).min(1).describe("what to record"),
      seconds: z.number().positive().describe("simulated seconds to record, e.g. 0.02 for 20 ms"),
      settle: z.number().min(0).optional().describe("simulated seconds to skip before recording (default 0)"),
      maxPoints: z.number().int().min(0).optional().describe("samples to return per signal (default 200; 0 for stats only)"),
      timeout: z.number().positive().optional().describe("give up after this many seconds of real time (default 120)"),
    },
    async (a) => {
      const timeout = a.timeout ?? 120;
      return json(await link.call("record", [a.signals, a.seconds, { settle: a.settle ?? 0, maxPoints: a.maxPoints ?? 200, timeout }], (timeout + 10) * 1000));
    });

  tool("control", "Run, pause, reset, step or fit",
    "Simulation control. run / pause; reset restarts the simulation from t = 0 (and clears a convergence error); step runs n time steps and pauses; fit centers and zooms the view on the whole circuit.",
    {
      action: z.enum(["run", "pause", "reset", "step", "fit"]),
      n: z.number().int().positive().optional().describe("for step: number of time steps (default 1)"),
    },
    async (a) => json(await link.call(a.action, a.action === "step" ? [a.n ?? 1] : [], 60000)));

  tool("highlight", "Highlight parts",
    "Selects the given parts on the canvas so the human sees what you mean. An empty list clears the highlight.",
    { ids: z.array(z.number().int()).describe("part ids, as in parts") },
    async (a) => json(a.ids.length ? await link.call("highlight", [a.ids]) : (await link.call("clearHighlight"), [])));

  tool("say", "Show a note on the canvas",
    "Shows a short note to the human in a box on the canvas, signed \"Claude\". An empty text removes it. Explanations belong in the chat; use this for a pointer while the human looks at the circuit.",
    { text: z.string() },
    async (a) => json(a.text ? (await link.call("say", [a.text]), { shown: true }) : (await link.call("unsay"), { shown: false })));

  tool("scope", "Add or clear scopes",
    "Adds a scope at the bottom of the canvas showing a part's voltage and current (as the human's \"View in New Scope\"), or with clear: true removes all scopes.",
    { id: z.number().int().optional().describe("part id"), clear: z.boolean().optional() },
    async (a) => {
      if (a.clear) return json(await link.call("clearScopes"));
      if (a.id == null) throw new Error("give a part id, or clear: true");
      return json(await link.call("scope", [a.id]));
    });

  tool("screenshot", "Screenshot of the canvas",
    "The circuit canvas as the human sees it (circuit and scopes, plus the note box), as a PNG. labels: true overlays part ids (#4, yellow) and nets: true net numbers (n3, blue), for this screenshot only, so you can map what you see back to parts.",
    { labels: z.boolean().optional(), nets: z.boolean().optional() },
    async (a) => {
      let restore: { labelsShown: boolean; netsShown: boolean } | null = null;
      if (a.labels != null || a.nets != null) {
        restore = (await link.call("status")) as any;
        await link.call("showLabels", [a.labels ?? false, { nets: a.nets ?? false }]);
      }
      try {
        const shot = (await link.call("screenshot", [], 30000)) as { mimeType: string; width: number; height: number; data: string };
        return {
          content: [
            { type: "image", data: shot.data, mimeType: shot.mimeType },
            { type: "text", text: `${shot.width}×${shot.height} px` },
          ],
        };
      } finally {
        if (restore) await link.call("showLabels", [restore.labelsShown, { nets: restore.netsShown }]).catch(() => {});
      }
    }, true);

  return server;
}
