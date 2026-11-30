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
    // element lines of an XML dump: one top-level child per line (scopes/adjustables included)
    return dump.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("<") && !l.startsWith("<cir") && !l.startsWith("</cir"));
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
    // frequency from rising crossings of the mean, interpolated between samples. A crossing
    // counts only once the signal has been below mean - hyst and then rises above mean + hyst,
    // so noise near the level doesn't add crossings; the time is where it passed the mean itself
    // (the old midpoint-with-hysteresis times drifted with a decaying amplitude and read low)
    const hyst = (max - min) * 0.1;
    let armed = false, cross = null; const ups = [];
    for (let i = 0; i < n; i++) {
      if (i > 0 && v[i - 1] < mean && v[i] >= mean) cross = t[i - 1] + ((mean - v[i - 1]) / (v[i] - v[i - 1])) * (t[i] - t[i - 1]);
      if (v[i] < mean - hyst) armed = true;
      else if (armed && v[i] > mean + hyst && cross != null) { ups.push(cross); armed = false; }
    }
    let freq = null;
    if (ups.length >= 2 && max - min > 1e-9) freq = (ups.length - 1) / (ups[ups.length - 1] - ups[0]);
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
    const list = elms();
    if (netsOn) {
      const seen = new Set();
      for (const ce of list) {
        const n = ce.getPostCount();
        for (let i = 0; i < n; i++) {
          const p = ce.getPost(i), node = ce.nodes[i]; if (!p || !node) continue;
          const key = p.x + "," + p.y; if (seen.has(key)) continue; seen.add(key);
          tag("n" + node.index, sx(p.x) + 14, sy(p.y) - 12, "rgba(0,90,200,0.85)", "#fff");
        }
      }
    }
    if (labelsOn) {
      list.forEach((ce, i) => {
        if (ce.getClassName() === "WireElm") return;
        tag("#" + i, sx((ce.x + ce.x2) / 2), sy((ce.y + ce.y2) / 2) + 18, "rgba(255,200,0,0.92)", "#000");
      });
    }
    g.restore();
  }

  // ---------- note box: short messages from the agent, visible to the human ----------
  function ensureNote() {
    if (noteBox) return noteBox;
    noteBox = document.createElement("div");
    Object.assign(noteBox.style, {
      position: "fixed", left: "12px", top: "0px", maxWidth: "380px", zIndex: 60,
      background: "rgba(30,30,40,0.94)", color: "#eee", font: "13px/1.4 system-ui, sans-serif",
      padding: "8px 28px 8px 10px", borderRadius: "6px", border: "1px solid #d97757",
      boxShadow: "0 2px 10px rgba(0,0,0,0.5)", display: "none", whiteSpace: "pre-wrap",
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
        "  scope(id) / clearScopes()      put a part on a scope at the bottom, for the human (and screenshots)",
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

    scope(id) {
      // same as right-click > "View in New Scope": shows the part's voltage/current in a scope at the bottom
      need();
      const ce = findElm(id);
      app.mouse.menuElm = ce;
      app.commands.menuPerformed("elm", "viewInScope");
      app.repaint();
      addLog("agent", "added a scope for #" + id);
      return { scopes: app.scopeManager.scopeCount };
    },
    fit() { need(); app.centerCircuit(); app.repaint(); return { transform: app.transform.slice() }; },
    clearScopes() { need(); app.scopeManager.clearScopes(); app.repaint(); return { scopes: 0 }; },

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
        g.fillStyle = "rgba(30,30,40,0.94)"; g.strokeStyle = "#d97757";
        g.fillRect(0, 0, n.width, n.height); g.strokeRect(0.5, 0.5, n.width - 1, n.height - 1);
        g.fillStyle = "#eee"; g.font = "13px system-ui, sans-serif"; g.textBaseline = "top";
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
