/*
  agent.js: a shared-session API for an AI agent working in CircuitJS
  alongside a human. Load it in the same page as CircuitJS (see agent.html).
  Everything lives on window.agent. Call agent.help() for a summary.

  Part of "CircuitJS Agent", built on CircuitJS1 (GPLv2), (C) Paul Falstad and Iain Sharp.
  This file is GPLv2-or-later as well.
*/
(function () {
  "use strict";

  const RC_NO_CENTER = 2, RC_KEEP_MODELS = 16;

  let app = null, sim = null;          // CirSim instance and window.CircuitJS1
  let baseline = null;                 // stateless dump the agent last saw
  const log = [];                      // activity log, newest last
  let recorder = null;                 // active recording, if any
  let labelsOn = false, netsOn = false, overlay = null;
  let noteBox = null;

  const ready = new Promise((resolve) => {
    const prev = window.oncircuitjsloaded;
    window.oncircuitjsloaded = (s) => {
      if (prev) try { prev(s); } catch (e) {}
      sim = s;
      const wait = () => {
        if (window.__app) { app = window.__app; hook(); resolve(); }
        else setTimeout(wait, 20);
      };
      wait();
    };
  });

  // ---------- helpers ----------
  function need() { if (!app) throw new Error("CircuitJS not loaded yet: await agent.ready"); }
  function elms() { return app.elmList; }
  function stateless() { return realSpeed(() => app.dumpCircuit(false)); }

  // record() runs the simulation flat out: it shadows app.getIterCount (what the speed slider
  // sets: time steps per frame) without moving the slider. CircuitJS still ends each frame after
  // 1000/minFrameRate ms, so the page stays responsive. The circuit dump stores the speed too
  // ("ic"), so dumps are taken with the real speed.
  const FULL_SPEED = 0.1 * Math.exp((260 - 61) / 24);    // the slider's maximum
  function fullSpeed(on) {
    if (on) app.getIterCount = () => FULL_SPEED;
    else delete app.getIterCount;
  }
  function realSpeed(fn) {
    if (!Object.prototype.hasOwnProperty.call(app, "getIterCount")) return fn();
    const fast = app.getIterCount;
    delete app.getIterCount;
    try { return fn(); } finally { app.getIterCount = fast; }
  }
  function addLog(who, what) {
    log.push({ t: new Date().toISOString().slice(11, 19), who, what });
    if (log.length > 200) log.shift();
  }
  function round(x, d = 6) {
    if (typeof x !== "number" || !isFinite(x)) return x;
    if (x === 0) return 0;
    return Number(x.toPrecision(d));
  }
  function tagLines(dump) {
    // the top-level elements of an XML dump, one entry each (an element spanning several lines is
    // joined). An undocked scope (<Scope>) counts by its position only: its scale settings (<o>)
    // follow the signal by themselves, like the docked scopes, which this dump leaves out anyway.
    const out = [];
    let cur = "", depth = 0;
    for (const raw of dump.split("\n")) {
      const l = raw.trim();
      if (!l.startsWith("<") || l.startsWith("<cir") || l.startsWith("</cir") || l.startsWith("<?")) continue;
      cur = depth === 0 ? l : cur + l;
      if (l.startsWith("</")) depth--;
      else if (!l.endsWith("/>") && !/<\/[^>]+>$/.test(l)) depth++;
      if (depth <= 0) { depth = 0; out.push(cur.startsWith("<Scope ") ? cur.replace(/<o\b[\s\S]*<\/o>/, "") : cur); }
    }
    return out;
  }
  function multisetDiff(a, b) {
    const count = new Map();
    for (const l of a) count.set(l, (count.get(l) || 0) + 1);
    const added = [];
    for (const l of b) {
      const c = count.get(l) || 0;
      if (c > 0) count.set(l, c - 1); else added.push(l);
    }
    const removed = [];
    for (const [l, c] of count) for (let i = 0; i < c; i++) removed.push(l);
    return { added, removed };
  }
  function info(ce) {
    const arr = new Array(20).fill(null);
    try { ce.getInfo(arr); } catch (e) {}
    return arr.filter((s) => s != null);
  }
  function postsOf(ce) {
    const out = [];
    const n = ce.getPostCount ? ce.getPostCount() : 0;
    for (let i = 0; i < n; i++) {
      const p = ce.getPost(i);
      const node = ce.nodes && ce.nodes[i];
      out.push({ x: p ? p.x : null, y: p ? p.y : null, net: node ? node.index : null, v: node ? round(node.v) : null });
    }
    return out;
  }
  function describe(ce, id) {
    let cur = null, vd = null;
    try { cur = ce.getCurrent(); } catch (e) {}
    try { vd = ce.getVoltageDiff(); } catch (e) {}
    const d = {
      id, type: ce.getClassName().replace(/Elm$/, ""),
      x: ce.x, y: ce.y, x2: ce.x2, y2: ce.y2,
      posts: postsOf(ce),
      current: round(cur), vdiff: round(vd),
      info: info(ce),
    };
    if (ce.isLabeledNodeElm && ce.isLabeledNodeElm()) d.label = ce.getName();
    return d;
  }
  function findElm(id) {
    const list = elms();
    if (typeof id !== "number" || id < 0 || id >= list.length) throw new Error("no part with id " + id + " (ids are 0.." + (list.length - 1) + ")");
    return list[id];
  }
  // a measurable signal -> function returning a number
  function signalFn(s) {
    if (typeof s === "string") {
      let m = s.match(/^\s*V\(\s*([^)]+?)\s*\)\s*$/i);
      if (m) {
        const name = m[1];
        if (/^#?\d+$/.test(name)) { const ce = findElm(+name.replace("#", "")); return () => ce.getVoltageDiff(); }
        return () => sim.getNodeVoltage(name);
      }
      m = s.match(/^\s*I\(\s*#?(\d+)\s*\)\s*$/i);
      if (m) { const ce = findElm(+m[1]); return () => ce.getCurrent(); }
      m = s.match(/^\s*net\s*(\d+)\s*$/i);
      if (m) { const k = +m[1]; return () => netVoltage(k); }
      throw new Error("unknown signal '" + s + "'. Use 'V(label)', 'V(#id)' (voltage across part), 'I(#id)', 'net N', or {x,y}, {part, post}");
    }
    if (s && typeof s === "object") {
      if ("x" in s && "y" in s) return () => pointVoltage(s.x, s.y);
      if ("part" in s) {
        const ce = findElm(s.part);
        if (s.post != null) return () => (ce.nodes[s.post] ? ce.nodes[s.post].v : NaN);
        if (s.what === "current") return () => ce.getCurrent();
        return () => ce.getVoltageDiff();
      }
    }
    throw new Error("bad signal: " + JSON.stringify(s));
  }
  function signalName(s) { return typeof s === "string" ? s.trim() : JSON.stringify(s); }
  function netVoltage(k) {
    if (k === 0) return 0;
    for (const ce of elms()) for (const n of ce.nodes || []) if (n.index === k) return n.v;
    return NaN;
  }
  function pointVoltage(x, y) {
    for (const ce of elms()) {
      const n = ce.getPostCount();
      for (let i = 0; i < n; i++) { const p = ce.getPost(i); if (p && p.x === x && p.y === y) return ce.nodes[i].v; }
    }
    return NaN;
  }
  function stats(t, v) {
    const n = v.length;
    if (!n) return null;
    let min = Infinity, max = -Infinity, sum = 0, sq = 0;
    for (const x of v) { if (x < min) min = x; if (x > max) max = x; sum += x; sq += x * x; }
    const mean = sum / n;
    // frequency: CircuitJS's own measurement, the same one as the scope's frequency readout
    // (rising crossings of the mean, interpolated between samples)
    const fm = sim.measureFrequency(v, t);
    const freq = fm ? fm.frequency : null;
    return {
      min: round(min), max: round(max), mean: round(mean), pp: round(max - min),
      rms: round(Math.sqrt(sq / n)), first: round(v[0]), last: round(v[n - 1]), freq: round(freq),
    };
  }

  // ---------- hooks into the simulator ----------
  let lastHumanCheck = 0;
  function hook() {
    sim.ontimestep = () => {
      if (!recorder) return;
      const t = sim.getTime();
      if (recorder.lastT != null && t < recorder.lastT) recorder.t0 = t;   // reset happened: start over from here
      recorder.lastT = t;
      if (t < recorder.t0) return;                       // still settling
      recorder.t.push(t);
      for (let i = 0; i < recorder.fns.length; i++) {
        let x; try { x = recorder.fns[i](); } catch (e) { x = NaN; }
        recorder.v[i].push(x);
      }
      if (t - recorder.t0 >= recorder.duration || recorder.t.length >= recorder.maxSteps) finishRecording();
    };
    sim.onupdate = () => {
      drawOverlay();
      placeNote();
      // a cheap watcher for edits the human makes, so the log shows them
      const now = performance.now();
      // skip the check while the agent edits (setCircuit sets hook.last itself when done), rather
      // than absorbing every change in that window, which would hide a human edit made in it
      if (now - lastHumanCheck > 1000 && !hook.agentEditing) {
        lastHumanCheck = now;
        try {
          const d = stateless();
          if (hook.last != null && d !== hook.last) addLog("human", "edited the circuit");
          hook.last = d;
        } catch (e) {}
      }
    };
  }
  function finishRecording() {
    const r = recorder; recorder = null;
    if (r.fast) fullSpeed(false);
    if (r.stopAfter) app.setSimRunning(false);
    r.resolve(r);
  }

  // ---------- overlay: part ids and net numbers ----------
  // The tags sit on the circuit canvas, so their colors follow the canvas background (black, or
  // white with Options > White Background), not the UI theme. Each tag clears 3:1 against that
  // background and its text 4.5:1 against the tag (WCAG).
  const TAG_COLORS = {
    dark:  { id: { bg: "#ffc800", fg: "#000000" }, net: { bg: "#7ab8ff", fg: "#000000" } },
    white: { id: { bg: "#8a5a00", fg: "#ffffff" }, net: { bg: "#0050b4", fg: "#ffffff" } },
  };
  function tagColors() {
    const item = app.menus && app.menus.printableCheckItem;
    return TAG_COLORS[item && item.getState() ? "white" : "dark"];
  }
  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("canvas");
    Object.assign(overlay.style, { position: "fixed", pointerEvents: "none", zIndex: 50, left: "0px", top: "0px" });
    document.body.appendChild(overlay);
    return overlay;
  }
  function drawOverlay() {
    if (!app) return;
    if (!labelsOn && !netsOn) { if (overlay) overlay.style.display = "none"; return; }
    const cv = app.ui && app.ui.cv; if (!cv) return;
    const o = ensureOverlay(); o.style.display = "block";
    const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    o.style.left = r.left + "px"; o.style.top = r.top + "px";
    o.style.width = r.width + "px"; o.style.height = r.height + "px";
    if (o.width !== Math.round(r.width * dpr)) o.width = Math.round(r.width * dpr);
    if (o.height !== Math.round(r.height * dpr)) o.height = Math.round(r.height * dpr);
    const g = o.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const areaH = app.circuitArea ? app.circuitArea.height : r.height;
    g.save(); g.beginPath(); g.rect(0, 0, r.width, areaH); g.clip();
    const T = app.transform;
    const sx = (x) => x * T[0] + T[4], sy = (y) => y * T[3] + T[5];
    g.font = "bold 12px monospace"; g.textBaseline = "middle"; g.textAlign = "center";
    const tag = (text, x, y, bg, fg) => {
      const w = g.measureText(text).width + 6;
      g.fillStyle = bg; g.fillRect(x - w / 2, y - 8, w, 16);
      g.fillStyle = fg; g.fillText(text, x, y);
    };
    const list = elms(), colors = tagColors();
    if (netsOn) {
      const seen = new Set();
      for (const ce of list) {
        const n = ce.getPostCount();
        for (let i = 0; i < n; i++) {
          const p = ce.getPost(i), node = ce.nodes[i]; if (!p || !node) continue;
          const key = p.x + "," + p.y; if (seen.has(key)) continue; seen.add(key);
          tag("n" + node.index, sx(p.x) + 14, sy(p.y) - 12, colors.net.bg, colors.net.fg);
        }
      }
    }
    if (labelsOn) {
      list.forEach((ce, i) => {
        if (ce.getClassName() === "WireElm") return;
        tag("#" + i, sx((ce.x + ce.x2) / 2), sy((ce.y + ce.y2) / 2) + 18, colors.id.bg, colors.id.fg);
      });
    }
    g.restore();
  }

  // ---------- note box: short messages from the agent, visible to the human ----------
  // An HTML element, so it takes CircuitJS's UI theme variables (light or dark); the fallbacks are
  // the light theme's values, for a CircuitJS without them. The orange border marks it as Claude's.
  function ensureNote() {
    if (noteBox) return noteBox;
    noteBox = document.createElement("div");
    Object.assign(noteBox.style, {
      position: "fixed", left: "12px", top: "0px", maxWidth: "380px", zIndex: 60,
      background: "var(--surface, #ffffff)", color: "var(--text, #1f2328)", font: "13px/1.4 system-ui, sans-serif",
      padding: "8px 28px 8px 10px", borderRadius: "6px", border: "1px solid #d97757",
      boxShadow: "var(--shadow, 0 8px 24px rgba(31,35,40,0.14), 0 1px 3px rgba(31,35,40,0.10))", display: "none", whiteSpace: "pre-wrap",
    });
    const x = document.createElement("span");
    x.textContent = "×";
    Object.assign(x.style, { position: "absolute", right: "8px", top: "4px", cursor: "pointer", fontSize: "16px" });
    x.onclick = () => (noteBox.style.display = "none");
    const body = document.createElement("div");
    noteBox.appendChild(x); noteBox.appendChild(body);
    noteBox._body = body;
    document.body.appendChild(noteBox);
    return noteBox;
  }
  function placeNote() {
    // keep the note inside the circuit area, its bottom edge just above the scopes
    if (!noteBox || noteBox.style.display === "none" || !app) return;
    const cv = app.ui && app.ui.cv; if (!cv) return;
    const r = cv.getBoundingClientRect();
    const areaH = app.circuitArea ? app.circuitArea.height : r.height;
    const top = Math.max(r.top + 8, r.top + areaH - noteBox.offsetHeight - 10);
    noteBox.style.left = (r.left + 12) + "px";
    noteBox.style.top = top + "px";
    noteBox.style.maxWidth = Math.max(200, Math.min(380, r.width - 24)) + "px";
  }

  // ---------- agent edits that aren't a whole-circuit replace ----------
  // Runs fn() as one agent action: optionally one undo step first, then keeps the "seen" baseline
  // and the human-edit watcher in step, so the agent's own change doesn't show up as the human's.
  function agentEdit(note, fn, opts = {}) {
    need();
    const before = stateless();
    if (opts.undo !== false) app.undoManager.pushUndo();
    let result;
    try { result = fn(); }
    finally {
      const after = stateless();
      if (baseline != null && after !== before) {
        if (baseline === before) baseline = after;
        else {
          // the human changed things the agent hasn't seen yet: keep those unseen, absorb only ours
          const d = multisetDiff(tagLines(before), tagLines(after));
          const lines = tagLines(baseline);
          for (const l of d.removed) { const k = lines.indexOf(l); if (k >= 0) lines.splice(k, 1); }
          baseline = lines.concat(d.added).join("\n");
        }
      }
      hook.last = after;
      app.repaint();
    }
    if (note) addLog("agent", note);
    return result;
  }

  // "10k", "2k2", "4.7u", "1meg", "5e-3", 1000 -> number (like CircuitJS's edit dialog)
  function parseUnits(v) {
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    let s = String(v).trim();
    s = s.replace(/([0-9]+)([pPnNuUmMkKgG])([0-9]+)/, "$1.$3$2").replace(/[mM][eE][gG]$/, "M");
    const m = s.match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([fpnuµmkKMGg]?)\s*[a-zA-ZΩ°%]*$/);
    if (!m) throw new Error("not a number: '" + v + "'");
    const mult = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9, g: 1e9 }[m[2]] || 1;
    return Number(m[1]) * mult;
  }
  function norm(s) { return String(s).toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9µω]+/g, " ").trim(); }

  // ---------- edit properties: the parts' (and Other Options') getEditInfo / setEditValue ----------
  // The "Other Options" object isn't reachable from outside CircuitJS; let the menu command
  // build it, and catch it before it opens a dialog.
  function optionsEditable() {
    const cm = app.commands, orig = cm.doEdit;
    let got = null;
    cm.doEdit = (e) => { got = e; };
    try { cm.menuPerformed("options", "other"); } finally { cm.doEdit = orig; }
    if (!got) throw new Error("couldn't reach the Other Options settings");
    return got;
  }
  function editableOf(target) {
    if (target === "options") return { obj: optionsEditable(), part: false };
    if (typeof target === "string" && /^#?\d+$/.test(target.trim())) target = +target.trim().replace("#", "");
    if (typeof target !== "number") throw new Error("properties target: a part id, or 'options' for the Other Options settings");
    return { obj: findElm(target), part: true, id: target };
  }
  function editInfos(obj) {
    const out = [];
    for (let i = 0; i < 200; i++) {
      let ei = null;
      try { ei = obj.getEditInfo(i); } catch (e) { break; }
      if (ei == null) break;
      out.push(ei);
    }
    return out;
  }
  function fieldName(ei) {
    return ei.name || (ei.checkbox && ei.checkbox.name) || (ei.button && ei.button.label) || "";
  }
  function fieldOf(ei, i) {
    const f = { index: i, name: fieldName(ei) };
    if (ei.checkbox) { f.kind = "checkbox"; f.value = ei.checkbox.getState(); }
    else if (ei.choice) { f.kind = "choice"; f.options = ei.choice.items.slice(); f.value = f.options[ei.choice.getSelectedIndex()] ?? null; }
    else if (ei.button) f.kind = "button";
    else if (ei.textArea) { f.kind = "textarea"; f.value = ei.textArea.value ?? ""; }
    else if (ei.widget || ei.loadFile) f.kind = "widget";
    else if (ei.isColor) { f.kind = "color"; f.value = ei.text; }
    else if (ei.text != null) { f.kind = "text"; f.value = ei.text; }
    else {
      f.kind = "number"; f.value = round(ei.value);
      if (ei.positive) f.positive = true;
      if (ei.nonNegative) f.nonNegative = true;
      if (ei.integer) f.integer = true;
    }
    if (ei.disabled) f.disabled = true;
    return f;
  }
  function findField(infos, key) {
    if (typeof key === "number" || /^\d+$/.test(String(key))) {
      const i = +key;
      if (i < 0 || i >= infos.length) throw new Error("no field " + key + " (fields are 0.." + (infos.length - 1) + ")");
      return i;
    }
    const k = String(key).trim().toLowerCase();
    let i = infos.findIndex((ei) => fieldName(ei).toLowerCase() === k);
    if (i < 0) i = infos.findIndex((ei) => norm(fieldName(ei)) === norm(key));
    if (i < 0) i = infos.findIndex((ei) => norm(fieldName(ei)).startsWith(norm(key)) && norm(key).length >= 3);
    if (i < 0) throw new Error("no field '" + key + "'. Fields: " + infos.map((ei, j) => j + " " + JSON.stringify(fieldName(ei))).join(", "));
    return i;
  }
  // set one field the way the edit dialog does: fill the EditInfo, call setEditValue, check its error
  function setField(obj, isPart, key, value) {
    const infos = editInfos(obj);
    const i = findField(infos, key), ei = infos[i], name = fieldName(ei) || "field " + i;
    if (ei.disabled) throw new Error(name + ": can't be changed here");
    if (!isPart && name === "Change Language") throw new Error("Change Language reloads the page; ask the human to do it");
    ei.error = null;
    if (ei.checkbox) ei.checkbox.setState(!!value);
    else if (ei.choice) {
      let idx = typeof value === "number" ? value : ei.choice.items.findIndex((s) => s.toLowerCase() === String(value).toLowerCase());
      if (idx < 0) idx = ei.choice.items.findIndex((s) => norm(s) === norm(value));
      if (!(idx >= 0 && idx < ei.choice.items.length)) throw new Error(name + ": no choice " + JSON.stringify(value) + ". Choices: " + JSON.stringify(ei.choice.items));
      ei.choice.select(idx); ei.value = idx;
    } else if (ei.button) { if (!value) return; }
    else if (ei.textArea) ei.textArea.value = String(value);
    else if (ei.widget || ei.loadFile) throw new Error(name + ": this field can only be edited in the dialog");
    else if (ei.isColor || ei.text != null) { ei.text = String(value); ei.textf = { value: String(value) }; }
    else {
      const v = parseUnits(value);
      if (!isFinite(v)) throw new Error(name + ": not a number: " + JSON.stringify(value));
      if (ei.positive && v <= 0) throw new Error(name + ": must be > 0");
      if (ei.nonNegative && v < 0) throw new Error(name + ": must be >= 0");
      if (ei.integer && !Number.isInteger(v)) throw new Error(name + ": must be an integer");
      ei.value = v; ei.textf = { value: String(value) };
    }
    const old = ei.choice || ei.checkbox || ei.button || ei.textArea || ei.text != null ? null : fieldOf(obj.getEditInfo(i), i).value;
    obj.setEditValue(i, ei);
    if (ei.error) throw new Error(name + ": " + ei.error);
    if (old != null && round(ei.value) !== old) {
      // many parts ignore a value they can't use (a resistance <= 0, say) without an error: say so
      let now = null;
      try { const e2 = obj.getEditInfo(i); if (e2 && fieldName(e2) === fieldName(ei)) now = fieldOf(e2, i).value; } catch (e) {}
      if (now === old) throw new Error(name + ": " + JSON.stringify(value) + " was not accepted; it is still " + old);
    }
    if (isPart && !ei.choice && !ei.checkbox && !ei.button && ei.text == null) {
      const adj = app.findAdjustable && app.findAdjustable(obj, i);   // keep a slider on this value in step
      if (adj) adj.setSliderValue(ei.value);
    }
  }
  function entriesOf(values) {
    if (Array.isArray(values)) return values;   // [[key, value], ...] keeps the order
    if (values && typeof values === "object") return Object.entries(values);
    throw new Error("values: an object {field: value} or a list of [field, value] pairs");
  }

  // ---------- settings: the Options menu, the sidebar sliders and Other Options ----------
  const DISPLAY = {       // setting -> Options menu check item (internal ids, not the localized labels)
    showCurrent: "dotsCheckItem", showVoltage: "voltsCheckItem", showPower: "powerCheckItem",
    showValues: "showValuesCheckItem", smallGrid: "smallGridCheckItem", toolbar: "toolbarCheckItem",
    crossHairs: "crossHairCheckItem", europeanResistors: "euroResistorCheckItem", showOhm: "showOhmCheckItem",
    iecGates: "euroGatesCheckItem", whiteBackground: "printableCheckItem", conventionalCurrent: "conventionCheckItem",
    disableEditing: "noEditCheckItem", mouseWheelEdit: "mouseWheelEditCheckItem",
  };
  const SLIDERS = { speed: "speedBar", currentSpeed: "currentBar", powerBrightness: "powerBar" };
  const OPTION_FIELDS = {  // setting -> Other Options field (English source names, as in EditOptions.ts)
    timeStep: "Time step size (s)", voltageRange: "Range for voltage color (V)",
    autoDCOnReset: "Auto-Run DC Operating Point on Reset", adjustTimeStep: "Auto-Adjust Timestep",
    minTimeStep: "Minimum time step size (s)", solver: "Matrix Solver",
    decimalDigits: "# of Decimal Digits (long format)", shortDecimalDigits: "# of Decimal Digits (short format)",
    minFrameRate: "Minimum Target Frame Rate", showPropsOnCreate: "Show Properties on Create",
    showPropsOnClick: "Show Properties on Click", developerMode: "Developer Mode",
  };
  const SOLVERS = ["auto", "dense", "sparse"];
  function readSettings() {
    const m = app.menus, s = app.sim, ui = app.ui;
    const out = {
      running: sim.isRunning(), time: round(sim.getTime()),
      timeStep: s.maxTimeStep, adjustTimeStep: !!s.adjustTimeStep, minTimeStep: s.minTimeStep,
      currentTimeStep: sim.getTimeStep(),
      speed: ui.speedBar.getValue(), speedRange: [ui.speedBar.min ?? 0, ui.speedBar.max ?? 260], stepsPerFrame: round(app.getIterCount(), 4),
      currentSpeed: ui.currentBar.getValue(), powerBrightness: ui.powerBar.getValue(),
      voltageRange: null, autoDCOnReset: !!app.autoDCOnReset, solver: SOLVERS[s.solverType] ?? s.solverType,
    };
    for (const [k, id] of Object.entries(DISPLAY)) out[k] = m[id].getState();
    try {
      const o = optionsEditable(), infos = editInfos(o);
      const get = (name) => { const ei = infos.find((e) => fieldName(e) === name); return ei ? (ei.checkbox ? ei.checkbox.getState() : round(ei.value)) : undefined; };
      out.voltageRange = get(OPTION_FIELDS.voltageRange);
      for (const k of ["decimalDigits", "shortDecimalDigits", "minFrameRate", "showPropsOnCreate", "showPropsOnClick", "developerMode"]) out[k] = get(OPTION_FIELDS[k]);
    } catch (e) {}
    return out;
  }
  function applySetting(k, v) {
    if (k in DISPLAY) {
      const item = app.menus[DISPLAY[k]];
      if (item.getState() !== !!v) item.toggle();   // same as a click: state plus its command
      return;
    }
    if (k in SLIDERS) {
      const bar = app.ui[SLIDERS[k]], n = Math.round(parseUnits(v));
      if (!isFinite(n)) throw new Error(k + ": not a number");
      bar.setValue(n);
      return;
    }
    if (k === "solver") {
      const idx = typeof v === "number" ? v : SOLVERS.indexOf(String(v).toLowerCase());
      if (!(idx >= 0 && idx < SOLVERS.length)) throw new Error("solver: one of " + SOLVERS.join(", "));
      return setField(optionsEditable(), false, OPTION_FIELDS.solver, idx);
    }
    if (k === "running") { app.setSimRunning(!!v); return; }
    if (k in OPTION_FIELDS) return setField(optionsEditable(), false, OPTION_FIELDS[k], v);
    throw new Error("unknown setting '" + k + "'. Settings: " + [...Object.keys(DISPLAY), ...Object.keys(SLIDERS), ...Object.keys(OPTION_FIELDS), "running"].join(", ") +
      ". Everything else in Other Options: properties('options') / setProperties('options', …)");
  }

  // ---------- scopes ----------
  const UNIT_NAMES = ["V", "A", "W", "Ω", "C"];
  const TRANSISTOR_VALUES = ["voltage", "ib", "ic", "ie", "vbe", "vbc", "vce"];
  // plotted quantity -> the scope's menu command (Scope.handleMenu)
  const QUANTITY_CMDS = {
    voltage: "showvoltage", current: "showcurrent", power: "showpower", resistance: "showresistance", charge: "showcharge",
    ib: "showib", ic: "showic", ie: "showie", vbe: "showvbe", vbc: "showvbc", vce: "showvce",
  };
  const READOUT_CMDS = {
    showScale: "showscale", peak: "showpeak", negativePeak: "shownegpeak", peakToPeak: "showp2p", frequency: "showfreq",
    average: "showaverage", rms: "showrms", dutyCycle: "showduty", phaseAngle: "showphaseangle", extendedInfo: "showelminfo",
    spectrum: "showfft", logSpectrum: "logspectrum",
  };
  const TRIGGER_MODES = ["free", "normal", "auto"], TRIGGER_EDGES = ["rising", "falling"];
  function scopeEntries() {
    const sm = app.scopeManager;
    try { sm.setupScopes(); } catch (e) {}           // drop emptied scopes, as the next frame would
    const out = [];
    for (let i = 0; i < sm.scopeCount; i++) out.push({ scope: sm.scopes[i], docked: true, slot: i });
    for (const ce of elms()) if (ce.isScopeElm && ce.isScopeElm() && ce.elmScope) out.push({ scope: ce.elmScope, docked: false, elm: ce });
    return out;
  }
  function scopeEntry(index) {
    const list = scopeEntries();
    if (typeof index !== "number" || index < 0 || index >= list.length)
      throw new Error("no scope " + index + (list.length ? " (scopes are 0.." + (list.length - 1) + ")" : " (there are no scopes)"));
    return list[index];
  }
  function quantityOf(p) {
    if (p.value === 7) return "power";
    if (p.value === 8) return "charge";
    if (p.elm && p.elm.isTransistorElm && p.elm.isTransistorElm()) return TRANSISTOR_VALUES[p.value] ?? String(p.value);
    return { 0: "voltage", 2: "resistance", 3: "current" }[p.value] ?? String(p.value);
  }
  function gridStepX(maxTimeStep, speed) {              // Scope.calcGridStepX for any speed
    const multa = [2.0, 2.5, 2.0];
    let gsx = 1e-15, k = 0;
    while (gsx < maxTimeStep * speed * 20) gsx *= multa[(k++) % 3];
    return gsx;
  }
  function plotInfo(s, p, i) {
    const id = elms().indexOf(p.elm);
    const d = { plot: i, part: id >= 0 ? id : null, quantity: quantityOf(p), units: UNIT_NAMES[p.units] ?? String(p.units), color: p.color };
    if (p.elm && p.elm.isLabeledNodeElm && p.elm.isLabeledNodeElm()) d.label = p.elm.getName();
    try { d.name = p.elm ? p.elm.getScopeText(p.value) : null; } catch (e) {}
    d.acCoupled = p.isAcCoupled();
    if (s.isManualScale()) { d.scale = round(p.manScale); d.position = p.manVPosition; }
    return d;
  }
  function scopeInfo(e, index) {
    const s = e.scope, p2 = s.plot2d, tr = s.trigger;
    const out = {
      index, docked: e.docked,
      title: s.getScopeLabelOrText() || null, label: s.getText(),
      plots: s.visiblePlots.map((p, i) => plotInfo(s, p, i)),
      speed: s.speed, timePerDiv: round(gridStepX(app.sim.maxTimeStep, s.speed)),
      timeSpan: round(s.rect.width * app.sim.maxTimeStep * s.speed),
      scaleMode: s.isManualScale() ? "manual" : s.maxScale ? "max" : "auto",
      divisions: s.manDivisions,
      autoScale: { V: s.scale[0], A: s.scale[1], W: s.scale[2], "Ω": s.scale[3], C: s.scale[4] },
      readouts: {},
      xy: p2.plotXY ? "xy" : p2.enabled ? "vi" : null,
      trigger: { mode: TRIGGER_MODES[tr.mode] ?? tr.mode, edge: TRIGGER_EDGES[tr.edge] ?? tr.edge, level: tr.level, source: tr.source },
    };
    if (e.docked) out.column = s.position; else { out.part = elms().indexOf(e.elm); }
    const hidden = s.plots.filter((p) => !s.visiblePlots.includes(p));
    if (hidden.length) out.hiddenPlots = hidden.map((p) => plotInfo(s, p, s.plots.indexOf(p)));
    out.readouts = {
      showScale: s.showScale, peak: s.showMax, negativePeak: s.showMin, peakToPeak: s.showP2P, frequency: s.showFreq,
      average: s.showAverage, rms: s.showRMS, dutyCycle: s.showDutyCycle, phaseAngle: s.fftPlot.showPhaseAngle,
      extendedInfo: s.showElmInfo, spectrum: s.fftPlot.enabled, logSpectrum: s.fftPlot.logSpectrum,
    };
    if (p2.enabled) Object.assign(out, { xyX: p2.plotX, xyY: p2.plotY, xyIncludeOrigin: p2.includeOrigin, xyAlignX: p2.alignX });
    return out;
  }
  // the text the scope draws (Max=…, frequency, RMS, labels…), caught with a recording stand-in for Graphics
  function scopeTexts(s) {
    const texts = [], noop = () => {};
    const ctx = new Proxy({}, { get: (t, k) => (k === "measureText" ? () => ({ width: 0 }) : noop), set: () => true });
    const g = new Proxy({}, {
      get: (t, k) => (k === "drawString" ? (str) => texts.push(String(str)) : k === "measureWidth" ? () => 0 : k === "context" ? ctx : noop),
      set: () => true,
    });
    const y = s.overlays.textY;
    try { s.overlays.draw(g); } catch (e) {} finally { s.overlays.textY = y; }
    return texts.filter((t) => t.trim() !== "");
  }
  function applyScopeSettings(s, set) {
    const has = (k) => set[k] !== undefined && set[k] !== null;
    const menu = (cmd, b) => s.handleMenu(cmd, !!b);
    // what is plotted
    for (const [k, cmd] of Object.entries(QUANTITY_CMDS)) if (has(k)) menu(cmd, set[k]);
    // X/Y
    if (has("xy")) {
      const v = set.xy;
      if (v === "vi" || v === "vvsi") { if (s.plot2d.plotXY) menu("plotxy", false); menu("showvvsi", true); }
      else if (v === "xy" || v === true) menu("plotxy", true);
      else if (v === "vceVsIc") menu("showvcevsic", true);
      else if (v === false || v === "none" || v === "off") { if (s.plot2d.plotXY) menu("plotxy", false); if (s.plot2d.enabled) menu("showvvsi", false); }
      else throw new Error("xy: 'xy', 'vi', 'vceVsIc' or false");
    }
    if (has("xyX")) s.plot2d.plotX = set.xyX;
    if (has("xyY")) s.plot2d.plotY = set.xyY;
    if (has("xyIncludeOrigin")) menu("xyorigin", set.xyIncludeOrigin);
    if (has("xyAlignX")) menu("xyalignx", set.xyAlignX);
    // vertical scale
    if (has("scaleMode")) {
      const m = String(set.scaleMode);
      if (m === "manual") s.setManualScale(true, true);
      else if (m === "auto" || m === "max") { s.setManualScale(false, false); s.setMaxScale(m === "max"); }
      else throw new Error("scaleMode: 'auto', 'max' or 'manual'");
    }
    if (has("divisions")) { const n = Math.round(parseUnits(set.divisions)); if (!(n > 0)) throw new Error("divisions: > 0"); s.setManDivisions(n); }
    if (has("channels")) {
      for (const c of [].concat(set.channels)) {
        const i = c.plot ?? 0;
        if (!(i >= 0 && i < s.visiblePlots.length)) throw new Error("channels: no plot " + i + " (plots are 0.." + (s.visiblePlots.length - 1) + ")");
        if (c.acCoupled != null) {
          if (c.acCoupled && !s.visiblePlots[i].canAcCouple()) throw new Error("plot " + i + ": only voltage plots can be AC coupled");
          s.visiblePlots[i].setAcCoupled(!!c.acCoupled);
        }
        if (c.scale != null || c.position != null) {
          if (!s.isManualScale()) s.setManualScale(true, true);   // a per-channel scale means manual scale
          if (c.scale != null) { const d = parseUnits(c.scale); if (!(d > 0)) throw new Error("scale: > 0"); s.setManualScaleValue(i, Math.max(1e-9, d)); }
          if (c.position != null) s.setPlotPosition(i, Math.max(-200, Math.min(200, Math.round(c.position))));
        }
      }
    }
    // horizontal scale
    if (has("timePerDiv")) {
      const want = parseUnits(set.timePerDiv);
      if (!(want > 0)) throw new Error("timePerDiv: > 0");
      let best = 1;
      for (let sp = 1; sp <= 1024; sp *= 2)
        if (Math.abs(Math.log(gridStepX(app.sim.maxTimeStep, sp) / want)) < Math.abs(Math.log(gridStepX(app.sim.maxTimeStep, best) / want))) best = sp;
      s.setSpeed(best);
    } else if (has("speed")) s.setSpeed(Math.round(parseUnits(set.speed)));
    // trigger
    if (has("trigger")) {
      const t = set.trigger;
      if (t.mode != null) {
        const m = typeof t.mode === "number" ? t.mode : TRIGGER_MODES.indexOf(String(t.mode).replace(/run$/i, "").toLowerCase());
        if (!(m >= 0 && m < 3)) throw new Error("trigger.mode: 'free', 'normal' or 'auto'");
        s.setTriggerMode(m);
      }
      if (t.edge != null) {
        const e = typeof t.edge === "number" ? t.edge : TRIGGER_EDGES.indexOf(String(t.edge).toLowerCase());
        if (!(e === 0 || e === 1)) throw new Error("trigger.edge: 'rising' or 'falling'");
        s.trigger.edge = e;
      }
      if (t.level != null) s.trigger.level = parseUnits(t.level);
      if (t.source != null) {
        if (!(t.source >= 0 && t.source < s.plots.length)) throw new Error("trigger.source: a plot index 0.." + (s.plots.length - 1));
        s.trigger.source = t.source;
      }
      s.resetGraph();
    }
    // readouts
    for (const [k, cmd] of Object.entries(READOUT_CMDS)) if (has(k)) menu(cmd, set[k]);
    if (set.label !== undefined) s.setText(set.label === "" ? null : set.label);
    const known = new Set([...Object.keys(QUANTITY_CMDS), ...Object.keys(READOUT_CMDS), "xy", "xyX", "xyY", "xyIncludeOrigin", "xyAlignX",
      "scaleMode", "divisions", "channels", "timePerDiv", "speed", "trigger", "label", "to", "floating"]);
    const unknown = Object.keys(set).filter((k) => !known.has(k));
    if (unknown.length) throw new Error("unknown scope setting(s) " + unknown.join(", ") + ". Known: " + [...known].join(", "));
  }
  // a scope's right-click menu command, as the human's click runs it
  function scopeMenu(e, item, plot) {
    const sm = app.scopeManager;
    sm.menuScope = e.docked ? e.slot : -1;
    sm.menuPlot = plot ?? -1;
    app.mouse.menuElm = e.docked ? null : e.elm;
    try { app.commands.menuPerformed("scopepop", item); }
    finally { sm.menuScope = -1; sm.menuPlot = -1; app.mouse.menuElm = null; }
  }
  function partOrLabel(target) {
    if (typeof target === "number") return findElm(target);
    if (typeof target === "string") {
      const t = target.trim();
      if (/^#?\d+$/.test(t)) return findElm(+t.replace("#", ""));
      const ce = elms().find((c) => c.isLabeledNodeElm && c.isLabeledNodeElm() && c.getName() === t);
      if (ce) return ce;
      throw new Error("no labeled node '" + t + "'. A scope shows a part or a labeled node; to watch another net, add a labeled node (<ln>) there first");
    }
    throw new Error("scope target: a part id or a labeled node's name");
  }

  // ---------- public API ----------
  const agent = {
    ready,

    help() {
      return [
        "CircuitJS agent API (all on window.agent; ids = index in the circuit dump, they shift when parts are deleted):",
        "  status()                       time, running, error message, part count, unseen human edits",
        "  getCircuit()                   circuit as XML (CircuitJS format). Also marks it as seen",
        "  parts({wires:false})           live list: id, type, coords, posts (x,y,net,v), current, vdiff, info",
        "  setCircuit(xml, note?, {fit})  replace circuit; keeps view unless fit:true; undoable with Ctrl+Z. XML or classic text",
        "  changes()                      what the human changed since you last looked: {added:[lines], removed:[lines]}",
        "  probe(target)                  target: id | 'label' | {x,y} | 'net 3'. Voltages, current, info",
        "  record(signals, seconds, {settle, maxPoints, timeout, realtime})   promise: stats (+ samples) over sim time, at full speed; settle = seconds to skip first",
        "                                 signals: 'V(label)', 'V(#id)', 'I(#id)', 'net N', {x,y}, {part,post}",
        "  run() / pause() / reset() / step(n) / fit()   fit() centers and zooms the view on the circuit",
        "  highlight(ids) / clearHighlight()   select parts so the human sees what you mean",
        "  scopes()                       scopes with their settings; readScope(i, {maxPoints}) = what scope i shows (data + texts)",
        "  addScope(id|'label', settings) new scope (settings.to = add to scope i, floating:true = undocked); scope() = same",
        "  setScope(i, settings)          plots (voltage/current/power/…), scaleMode, channels, timePerDiv, trigger, readouts, xy, label",
        "  scopeAction(i, action)         remove, stack, unstack, combine, removePlot, reset, dock, undock; stackAll… without i",
        "  removeScope(i) / clearScopes()",
        "  properties(id|'options')       a part's edit-dialog fields (or Other Options); setProperties(id, {field: value}, note)",
        "  settings() / setSettings({…})  time step, speed sliders, voltage range, Options menu display flags",
        "  showLabels(bool, {nets:bool})  overlay #ids (yellow) and net numbers (blue) for screenshots",
        "  say(text) / unsay()            show a short note on the canvas",
        "  activity(n)                    recent actions by human and agent",
        "  screenshot()                   the canvas with overlay and note as PNG: {mimeType, width, height, data (base64)}",
      ].join("\n");
    },

    status() {
      need();
      let unseen = null;
      if (baseline != null) { const d = multisetDiff(tagLines(baseline), tagLines(stateless())); unseen = d.added.length + d.removed.length; }
      return {
        time: round(sim.getTime()), running: sim.isRunning(), timeStep: sim.getTimeStep(),
        maxTimeStep: sim.getMaxTimeStep(),
        error: app.stopMessage || null,
        parts: elms().length,
        unseenChanges: unseen,   // null until you first call getCircuit()/changes()
        labelsShown: labelsOn, netsShown: netsOn,
      };
    },

    getCircuit() { need(); baseline = stateless(); return realSpeed(() => app.dumpCircuit(true)); },

    parts(opts = {}) {
      need();
      if (baseline == null) baseline = stateless();
      const out = [];
      elms().forEach((ce, i) => {
        if (!opts.wires && ce.getClassName() === "WireElm") return;
        out.push(describe(ce, i));
      });
      return out;
    },

    async setCircuit(text, note, opts = {}) {
      need();
      if (typeof text !== "string" || !text.trim()) throw new Error("setCircuit needs circuit text");
      hook.agentEditing = true;
      try {
        app.undoManager.pushUndo();                       // so Ctrl+Z undoes the agent's edit
        const wasRunning = sim.isRunning();
        await app.loader.readCircuit(text, RC_NO_CENTER | RC_KEEP_MODELS);
        app.needAnalyze && app.needAnalyze();
        if (wasRunning) app.setSimRunning(true);
        if (opts.fit) app.centerCircuit();
        baseline = stateless();
        hook.last = baseline;
      } finally {
        setTimeout(() => (hook.agentEditing = false), 1200);
      }
      if (elms().length === 0) {
        app.undoManager.doUndo();                         // nothing parsed: put the old circuit back
        baseline = stateless(); hook.last = baseline;
        return { ok: false, error: "no parts could be read from that text; circuit left unchanged", parts: elms().length };
      }
      addLog("agent", note || "replaced the circuit");
      await new Promise((r) => setTimeout(r, 250));     // let it draw once (text labels resize themselves)
      baseline = stateless(); hook.last = baseline;
      return { ok: !app.stopMessage, error: app.stopMessage || null, parts: elms().length };
    },

    changes() {
      need();
      const now = stateless();
      if (baseline == null) { baseline = now; return { added: [], removed: [], note: "first look: baseline set, call getCircuit() to read the circuit" }; }
      const d = multisetDiff(tagLines(baseline), tagLines(now));
      baseline = now;
      return d;
    },

    probe(target) {
      need();
      if (typeof target === "number") return describe(findElm(target), target);
      if (typeof target === "string") {
        const m = target.match(/^\s*net\s*(\d+)\s*$/i);
        if (m) return { net: +m[1], v: round(netVoltage(+m[1])) };
        return { label: target, v: round(sim.getNodeVoltage(target)) };
      }
      if (target && "x" in target) return { x: target.x, y: target.y, v: round(pointVoltage(target.x, target.y)) };
      throw new Error("probe(id | 'label' | 'net N' | {x,y})");
    },

    record(signals, seconds, opts = {}) {
      need();
      if (recorder) return Promise.reject(new Error("a recording is already running"));
      if (!Array.isArray(signals)) signals = [signals];
      const fns = signals.map(signalFn);
      const maxPoints = opts.maxPoints ?? 200;
      return new Promise((resolve, reject) => {
        const wasRunning = sim.isRunning();
        let timer = null;
        const finish = (r) => {
          if (timer) clearTimeout(timer);
          const t = r.t.map((x) => x - r.t0);
          const out = { seconds: round(t.length ? t[t.length - 1] : 0), steps: t.length, signals: {} };
          const stride = Math.max(1, Math.ceil(t.length / maxPoints));
          signals.forEach((s, i) => {
            const v = r.v[i];
            const entry = { stats: stats(t, v) };
            if (maxPoints > 0) {
              entry.t = []; entry.v = [];
              for (let k = 0; k < t.length; k += stride) { entry.t.push(round(t[k], 5)); entry.v.push(round(v[k], 5)); }
            }
            out.signals[signalName(s)] = entry;
          });
          if (app.stopMessage) out.error = app.stopMessage;
          addLog("agent", "recorded " + signals.map(signalName).join(", ") + " for " + out.seconds + " s");
          resolve(out);
        };
        const rec = recorder = {
          fns, t: [], v: fns.map(() => []), t0: sim.getTime() + (opts.settle || 0), duration: seconds,
          maxSteps: opts.maxSteps || 2e6, stopAfter: !wasRunning, resolve: finish, fast: !opts.realtime,
        };
        if (rec.fast) fullSpeed(true);
        if (opts.timeout > 0) {
          // a real-time limit: browsers throttle timers in background tabs, so the simulation crawls there
          timer = setTimeout(() => {
            if (recorder !== rec) return;
            recorder = null;
            if (rec.fast) fullSpeed(false);
            if (rec.stopAfter) app.setSimRunning(false);
            const got = rec.t.length ? rec.t[rec.t.length - 1] - rec.t0 : 0;
            reject(new Error("record timed out after " + opts.timeout + " s of real time, with " + round(got, 4) + " of " + seconds +
              " s of simulated time recorded. Browsers slow down background tabs: keep the DuplexLab tab visible, record less, or use a larger time step"));
          }, opts.timeout * 1000);
        }
        if (!wasRunning) app.setSimRunning(true);
      });
    },

    run() { need(); app.setSimRunning(true); return this.status(); },
    pause() { need(); app.setSimRunning(false); return this.status(); },
    reset() { need(); app.resetAction(); addLog("agent", "reset the simulation"); return this.status(); },
    async step(n = 1) {
      need();
      // runs n timesteps of simulation, then pauses
      const r = await this.record(["net 0"], Infinity, { maxSteps: n, maxPoints: 0 });
      return { steps: r.steps, time: round(sim.getTime()) };
    },

    highlight(ids) {
      need();
      if (!Array.isArray(ids)) ids = [ids];
      for (const ce of elms()) ce.setSelected(false);
      for (const id of ids) findElm(id).setSelected(true);
      app.repaint();
      addLog("agent", "highlighted #" + ids.join(", #"));
      return ids;
    },
    clearHighlight() { need(); for (const ce of elms()) ce.setSelected(false); app.repaint(); },

    scope(id, settings) { return this.addScope(id, settings); },
    fit() { need(); app.centerCircuit(); app.repaint(); return { transform: app.transform.slice() }; },
    clearScopes() {
      need();
      agentEdit("removed all scopes", () => {
        app.scopeManager.clearScopes();
        for (let i = elms().length - 1; i >= 0; i--) {        // and the undocked ones
          const ce = elms()[i];
          if (ce.isScopeElm && ce.isScopeElm()) { ce.delete(); elms().splice(i, 1); app.needAnalyze(); }
        }
      });
      return { scopes: 0 };
    },

    // ----- scopes -----
    scopes() { need(); return scopeEntries().map(scopeInfo); },

    addScope(target, settings = {}) {
      // as right-click > "View in New Scope" (or "View in Undocked Scope", "Add to Existing Scope")
      need();
      settings = settings || {};
      const ce = partOrLabel(target);
      const before = new Set(scopeEntries().map((e) => e.scope));
      if (settings.to != null) scopeEntry(settings.to);       // check it exists
      const what = typeof target === "number" ? "#" + target : JSON.stringify(target);
      return agentEdit("added " + what + (settings.to != null ? " to scope " + settings.to : " to a new scope"), () => {
        app.mouse.menuElm = ce;
        try {
          app.commands.menuPerformed("elm", settings.to != null ? "addToScope" + settings.to : settings.floating ? "viewInFloatScope" : "viewInScope");
        } finally { app.mouse.menuElm = null; }
        const list = scopeEntries();
        let index = settings.to != null ? settings.to : list.findIndex((e) => !before.has(e.scope));
        if (index < 0) throw new Error("no room for another scope (CircuitJS allows 20)");
        const rest = Object.assign({}, settings); delete rest.to; delete rest.floating;
        if (Object.keys(rest).length) applyScopeSettings(list[index].scope, rest);
        return Object.assign({ scopes: list.length }, scopeInfo(list[index], index));
      });
    },

    setScope(index, settings = {}) {
      need();
      const e = scopeEntry(index);
      return agentEdit("changed scope " + index + ": " + Object.keys(settings).join(", "), () => {
        applyScopeSettings(e.scope, settings);
        return scopeInfo(scopeEntry(index), index);
      });
    },

    removeScope(index) { return this.scopeAction(index, "remove"); },

    scopeAction(index, action, plot) {
      // a scope's right-click menu (remove, stack, …) or, without an index, the Scopes menu (stackAll, …)
      need();
      const global = { stackAll: "stackAll", unstackAll: "unstackAll", combineAll: "combineAll", separateAll: "separateAll" };
      if (typeof index === "string" && global[index]) { plot = action; action = index; index = null; }
      if (global[action]) {
        agentEdit("scopes: " + action, () => { app.scopeManager[action](); });
        return this.scopes();
      }
      const items = { remove: "remove", stack: "stack", unstack: "unstack", combine: "combine", removePlot: "removeplot",
        reset: "reset", dock: "dock", undock: "undock", saveAsDefault: null };
      if (!(action in items)) throw new Error("scope action: one of " + [...Object.keys(items), ...Object.keys(global)].join(", "));
      const e = scopeEntry(index);
      if ((action === "stack" || action === "unstack" || action === "combine" || action === "undock") && !e.docked)
        throw new Error(action + ": only for docked scopes (scope " + index + " is undocked)");
      if (action === "dock" && e.docked) throw new Error("scope " + index + " is already docked");
      if (action === "removePlot" && !(plot >= 0 && plot < e.scope.visiblePlots.length)) throw new Error("removePlot: give a plot index 0.." + (e.scope.visiblePlots.length - 1));
      agentEdit("scope " + index + ": " + action, () => {
        if (action === "saveAsDefault") e.scope.saveAsDefault();
        else {
          scopeMenu(e, items[action], plot);
          if (action === "dock" || action === "undock") app.needAnalyze();
        }
      }, { undo: action !== "saveAsDefault" && action !== "reset" });
      return this.scopes();
    },

    readScope(index, opts = {}) {
      // what the scope shows right now: per plot the min/max per pixel column, plus the drawn text
      need();
      const e = scopeEntry(index), s = e.scope;
      const maxPoints = opts.maxPoints ?? 200;
      const dt = app.sim.maxTimeStep * s.speed;
      const out = scopeInfo(e, index);
      out.texts = scopeTexts(s);
      out.timePerDiv = round(s.gridStepX || out.timePerDiv);
      out.triggered = s.trigger.isActive() ? s.isTriggered() : null;
      out.plots = s.visiblePlots.map((p, i) => {
        const d = plotInfo(s, p, i);
        const sdi = s.overlays.makeSdi(p);
        const lo = [], hi = [];
        for (const k of sdi) { lo.push(sdi.getMin()); hi.push(sdi.getMax()); }
        if (lo.length) {
          let min = Infinity, max = -Infinity, sum = 0;
          for (let k = 0; k < lo.length; k++) { min = Math.min(min, lo[k]); max = Math.max(max, hi[k]); sum += (lo[k] + hi[k]) / 2; }
          d.stats = { min: round(min), max: round(max), pp: round(max - min), mean: round(sum / lo.length), columns: lo.length, seconds: round(lo.length * dt) };
        } else d.stats = null;
        d.unitsPerDiv = round(p.gridStepY);
        if (maxPoints > 0 && lo.length) {
          const stride = Math.max(1, Math.ceil(lo.length / maxPoints));
          d.t = []; d.min = []; d.max = [];
          for (let k = 0; k < lo.length; k += stride) {
            let a = Infinity, b = -Infinity;
            for (let j = k; j < Math.min(lo.length, k + stride); j++) { a = Math.min(a, lo[j]); b = Math.max(b, hi[j]); }
            d.t.push(round(k * dt, 5)); d.min.push(round(a, 5)); d.max.push(round(b, 5));
          }
        }
        return d;
      });
      return out;
    },

    // ----- part properties (the edit dialog), also 'options' = Other Options -----
    properties(target) {
      need();
      const t = editableOf(target);
      const out = { fields: editInfos(t.obj).map(fieldOf) };
      if (t.part) { out.id = t.id; out.type = t.obj.getClassName().replace(/Elm$/, ""); }
      else out.target = "options";
      return out;
    },

    setProperties(target, values, note) {
      need();
      const t = editableOf(target);
      const entries = entriesOf(values);
      const what = t.part ? "#" + t.id : "Other Options";
      agentEdit(note || "set " + what + " " + entries.map(([k, v]) => k + "=" + JSON.stringify(v)).join(", "), () => {
        // one field at a time, re-reading the list: a choice (say, a waveform) can change the fields after it
        for (const [k, v] of entries) setField(t.obj, t.part, k, v);
        app.needAnalyze();
      });
      return this.properties(target);
    },

    // ----- simulation and display settings (Options menu, sidebar sliders, Other Options) -----
    settings() { need(); return readSettings(); },

    setSettings(values, note) {
      need();
      const entries = entriesOf(values);
      // adjustTimeStep first: Other Options only has the minimum time step while it is on
      entries.sort((a, b) => (b[0] === "adjustTimeStep") - (a[0] === "adjustTimeStep"));
      agentEdit(note || "settings: " + entries.map(([k, v]) => k + "=" + JSON.stringify(v)).join(", "), () => {
        for (const [k, v] of entries) applySetting(k, v);
        app.needAnalyze();
      });
      return readSettings();
    },

    showLabels(on = true, opts = {}) {
      labelsOn = !!on; netsOn = !!(opts.nets ?? false);
      drawOverlay();
      return { labels: labelsOn, nets: netsOn };
    },

    say(text) {
      const b = ensureNote();
      b._body.textContent = "Claude: " + text;
      b.style.display = "block";
      placeNote();
      addLog("agent", "said: " + text);
    },
    unsay() { if (noteBox) noteBox.style.display = "none"; },

    activity(n = 20) { return log.slice(-n); },

    screenshot() {
      // the canvas as the human sees it (circuit and scopes), plus the id/net overlay and the note box
      need();
      const cv = app.ui && app.ui.cv; if (!cv) throw new Error("no canvas yet");
      drawOverlay();
      const out = document.createElement("canvas");
      out.width = cv.width; out.height = cv.height;
      const g = out.getContext("2d");
      g.drawImage(cv, 0, 0);
      if (overlay && overlay.style.display !== "none") g.drawImage(overlay, 0, 0, out.width, out.height);
      if (noteBox && noteBox.style.display !== "none") {
        const r = cv.getBoundingClientRect(), n = noteBox.getBoundingClientRect();
        const k = r.width ? out.width / r.width : 1;
        g.save(); g.scale(k, k); g.translate(n.left - r.left, n.top - r.top);
        // the box's own computed colors, so the PNG matches the screen in either UI theme
        const cs = getComputedStyle(noteBox);
        g.fillStyle = cs.backgroundColor; g.strokeStyle = cs.borderTopColor;
        g.fillRect(0, 0, n.width, n.height); g.strokeRect(0.5, 0.5, n.width - 1, n.height - 1);
        g.fillStyle = cs.color; g.font = "13px system-ui, sans-serif"; g.textBaseline = "top";
        // same line breaks as the box: wrap by measured width
        const maxW = n.width - 38; let y = 8;
        for (const para of noteBox._body.textContent.split("\n")) {
          let line = "";
          for (const word of para.split(" ")) {
            const t = line ? line + " " + word : word;
            if (line && g.measureText(t).width > maxW) { g.fillText(line, 10, y); y += 18; line = word; } else line = t;
          }
          g.fillText(line, 10, y); y += 18;
        }
        g.restore();
      }
      const url = out.toDataURL("image/png");
      return { mimeType: "image/png", width: out.width, height: out.height, data: url.slice(url.indexOf(",") + 1) };
    },
  };

  window.agent = agent;
})();
