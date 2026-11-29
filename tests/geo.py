import asyncio, json
from playwright.async_api import async_playwright
X = """<cir f="1" ts="0.000005" ic="10" cb="50" pb="50" vr="5" mts="5e-11">
  <v x="64 304 64 176" f="0" wf="0" maxv="9"/>
  <t x="208 240 256 240" f="0" pn="1" be="100" mo="default"/>
  <a x="336 240 432 240" f="8" ma="15" mi="-15" ga="100000"/>
  <f x="512 240 560 240" f="0" mo="default"/>
  <d x="640 240 704 240" f="2" mo="default"/>
  <pt x="784 192 784 288" f="1" ma="10000" po="0.5" sl="Pot"/>
</cir>"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        pg.on("pageerror", lambda e: print("PAGEERROR", e))
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        print(await pg.evaluate("async (t)=> await agent.setCircuit(t)", X))
        await pg.wait_for_timeout(500)
        for q in await pg.evaluate("agent.parts()"):
            print(q["id"], q["type"], [(p["x"],p["y"],p["v"]) for p in q["posts"]], q["info"][:2])
        print(await pg.evaluate("agent.scope(0)"))
        await pg.evaluate("agent.showLabels(true)")
        await pg.wait_for_timeout(500)
        await pg.screenshot(path="out/geo.png")
        await b.close()
asyncio.run(main())
