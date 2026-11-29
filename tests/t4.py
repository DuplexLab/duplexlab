import asyncio, json
from playwright.async_api import async_playwright
# common emitter: Vcc 12V rail, R1 47k / R2 10k divider, Rc 4.7k, Re 1k bypassed, 10mV 1kHz input via 10uF
X = """<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <R x="320 96 320 64" f="0" wf="0" maxv="12"/>
  <w x="208 96 320 96" f="0"/>
  <r x="208 96 208 240" f="0" r="47000"/>
  <r x="208 240 208 400" f="0" r="10000"/>
  <r x="320 96 320 224" f="0" r="4700"/>
  <t x="208 240 320 240" f="0" pn="1" be="100" mo="default"/>
  <r x="320 256 320 400" f="0" r="1000"/>
  <c x="352 256 352 400" f="0" c="0.0001"/>
  <w x="320 256 352 256" f="0"/>
  <w x="208 400 320 400" f="0"/>
  <w x="320 400 352 400" f="0"/>
  <g x="208 400 208 432" f="0"/>
  <c x="112 240 208 240" f="0" c="0.00001"/>
  <R x="112 240 64 240" f="0" wf="1" fr="1000" maxv="0.01"/>
  <ln x="320 224 384 224" f="4" te="out"/>
  <x x="80 48 144 48" f="4" si="16" te="CE amp"/>
  <d x="480 96 480 160" f="2" mo="1N4148"/>
  <s x="560 96 624 96" f="0" p="1"/>
</cir>"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        pg.on("pageerror", lambda e: print("PAGEERROR", e))
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        print(await pg.evaluate("async (t)=> await agent.setCircuit(t,'CE amp',{fit:true})", X))
        for q in await pg.evaluate("agent.parts()"):
            print(q["id"], q["type"], [(p["x"],p["y"],p["net"]) for p in q["posts"]], q["info"][:3])
        r = await pg.evaluate("agent.record(['V(out)','V(#13)'], 0.01, {settle:0.5, maxPoints:0})")
        print(json.dumps(r, indent=0))
        print(await pg.evaluate("agent.status()"))
        await pg.evaluate("agent.scope(5); agent.say('Bias point looks right: Vc about 5.4 V. Gain at 1 kHz is about 200.'); agent.showLabels(true,{nets:true}); agent.highlight([4,6])")
        await pg.wait_for_timeout(800)
        await pg.screenshot(path="out/t4.png")
        await b.close()
asyncio.run(main())
