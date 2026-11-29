/*
  bridge.js: connects the page to the DuplexLab helper, which forwards MCP tool calls here.
  The helper sets window.DUPLEXLAB_BRIDGE (the WebSocket path) in the pages it serves; without
  it (the page served by scripts/serve.mjs, by the tests, or by any plain web server) this file
  does nothing.

  Protocol, one JSON object per message:
    helper -> page   {id, method, args}       method is a window.agent method name
    page -> helper   {id, result} | {id, error: {message}}
    page -> helper   {type: "hello", href, title}   once per connection

  DuplexLab, GPLv2-or-later.
*/
(function () {
  "use strict";
  const path = window.DUPLEXLAB_BRIDGE;
  if (typeof path !== "string" || !window.WebSocket) return;

  const MIN_DELAY = 500, MAX_DELAY = 3000;
  let delay = MIN_DELAY, ws = null;
  const bridge = { connected: false, calls: 0 };
  window.duplexlabBridge = bridge;   // for debugging; not part of the agent API

  // results must survive JSON: drop functions and DOM nodes, keep NaN/Infinity readable
  function serializable(x) {
    return JSON.parse(JSON.stringify(x === undefined ? null : x, (k, v) =>
      typeof v === "number" && !isFinite(v) ? String(v) : (typeof v === "function" || v instanceof Node) ? undefined : v));
  }

  async function handle(msg) {
    const { id, method, args } = msg;
    let reply;
    try {
      await window.agent.ready;
      const fn = window.agent[method];
      if (typeof fn !== "function" || method === "ready") throw new Error("unknown agent method '" + method + "'");
      const result = await fn.apply(window.agent, Array.isArray(args) ? args : []);
      reply = { id, result: serializable(result) };
    } catch (e) {
      reply = { id, error: { message: (e && e.message) || String(e) } };
    }
    bridge.calls++;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
  }

  function connect() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    let sock;
    try { sock = new WebSocket(proto + "//" + location.host + path); } catch (e) { return retry(); }
    ws = sock;
    sock.onopen = () => {
      delay = MIN_DELAY;
      bridge.connected = true;
      sock.send(JSON.stringify({ type: "hello", href: location.href, title: document.title }));
    };
    sock.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg && msg.id != null && typeof msg.method === "string") handle(msg);
    };
    sock.onclose = () => {
      bridge.connected = false;
      if (ws === sock) { ws = null; retry(); }
    };
    sock.onerror = () => {};   // onclose follows
  }

  function retry() {
    setTimeout(connect, delay);
    delay = Math.min(MAX_DELAY, delay * 2);
  }

  // connect once CircuitJS is up, so the first call doesn't wait on loading
  (window.agent && window.agent.ready ? window.agent.ready : Promise.resolve()).then(connect, connect);
})();
