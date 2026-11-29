import asyncio, json
from playwright.async_api import async_playwright
X = """<cir f="1" ts="0.000001" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <c x="240 160 240 320" f="0" c="0.00001" iv="5"/>
  <l x="400 160 400 320" f="0" l="0.01"/>
  <r x="560 160 560 320" f="0" r="1000"/>
  <w x="240 160 400 160" f="0"/>
  <w x="400 160 560 160" f="0"/>
  <w x="240 320 400 320" f="0"/>
  <w x="400 320 560 320" f="0"/>
  <g x="400 320 400 352" f="0"/>
  <ln x="560 160 624 160" f="4" te="tank"/>
  <x x="240 96 304 96" f="4" si="20" te="LC tank: 10 µF, 10 mH, f0 ≈ 503 Hz. Press Reset to ring it again"/>
</cir>"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":800,"height":919})
        pg.on("pageerror", lambda e: print("PAGEERROR", e))
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        print(await pg.evaluate("async (t)=> await agent.setCircuit(t,'LC tank',{fit:true})", X))
        await pg.evaluate("agent.reset()")
        r = await pg.evaluate("agent.record(['V(tank)','I(#1)'], 0.02, {maxPoints:0})")
        print(json.dumps(r))
        r2 = await pg.evaluate("agent.record(['V(tank)'], 0.004, {maxPoints:0})")
        print("later window", r2["signals"]["V(tank)"]["stats"])
        await pg.evaluate("agent.clearScopes(); agent.scope(0); agent.scope(1); agent.fit(); agent.reset(); agent.showLabels(true,{nets:true}); agent.say('LC tank: 10 µF ‖ 10 mH ‖ 1 kΩ. Rings at ~500 Hz and decays with τ ≈ 20 ms. Press Reset to ring it again.')")
        await pg.wait_for_timeout(2500)
        await pg.screenshot(path="out/tank2.png")
        print(await pg.evaluate("(()=>{const b=[...document.querySelectorAll(\"div\")].find(d=>d.textContent.startsWith(\"×Claude\"));const r=b.getBoundingClientRect();const c=__app.ui.cv.getBoundingClientRect();return {noteBottom:r.bottom, scopeTop:c.top+__app.circuitArea.height}})()"))
        await b.close()
asyncio.run(main())
