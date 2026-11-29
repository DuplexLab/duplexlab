# Tests

Headless browser tests used while building the first version. They drive `site/` through
`window.agent` exactly as an agent would. Not a test suite yet: scripts that print what they
measured, to be turned into real assertions in the code session.

## Running

```
pip install playwright        # plus a Chrome or Chromium
cd site && python3 -m http.server 8765 &
cd tests && mkdir -p out && python3 t1.py
```

The scripts expect the site at `http://localhost:8765/` and Chrome at `/usr/bin/google-chrome`
(change `executable_path` otherwise). Screenshots go to `out/`.

| Script | What it checks |
| --- | --- |
| `t1.py` | read parts, record the LRC example (≈41 Hz), replace the circuit with classic text, labels, highlight, note |
| `t2.py` | one Ctrl+Z undoes an agent edit |
| `t3.py` | a human deletes a part with the mouse and `changes()` reports it; probes by label, net and point; bad input is rejected |
| `t4.py` | common-emitter amplifier from the cheat sheet: bias point and gain (≈246) |
| `t5.py` | no spurious "unseen changes" after an agent edit |
| `geo.py` | pin order of source, transistor, op-amp, MOSFET, diode, potentiometer |
| `tank.py`, `tank2.py` | LC tank rings at ≈500 Hz, τ ≈ 20 ms; note box sits above the scopes |
| `tags.py` | loads all bundled example circuits and collects every XML tag (result in `../reference/part-tags.json`) |
