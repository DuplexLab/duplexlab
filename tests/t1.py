import asyncio, json
from playwright.async_api import async_playwright
RC = """$ 1 0.000005 10 50 5 50
R 96 176 96 96 0 2 500 2.5 2.5 0 0.5
r 96 176 256 176 0 1000
c 256 176 256 304 0 0.000001 0
g 256 304 256 336 0
w 256 176 368 176 0
207 368 176 416 176 4 out
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        pg.on("pageerror", lambda e: print("PAGEERROR", e))
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app", timeout=20000)
        await pg.evaluate("agent.ready")
        print("STATUS", await pg.evaluate("agent.status()"))
        parts = await pg.evaluate("agent.parts()")
        for x in parts: print("PART", x["id"], x["type"], x["info"][:3], x["current"])
        r = await pg.evaluate("agent.record(['V(#3)','I(#4)'], 0.2, {maxPoints:0})")
        print("REC", json.dumps(r)[:600])
        res = await pg.evaluate("async (t)=> await agent.setCircuit(t, 'RC low-pass test')", RC)
        print("SET", res)
        await pg.wait_for_timeout(500)
        print("XML", await pg.evaluate("agent.getCircuit()"))
        r = await pg.evaluate("agent.record(['V(out)'], 0.01, {maxPoints:0})")
        print("REC2", r)
        await pg.evaluate("agent.showLabels(true,{nets:true}); agent.highlight([1]); agent.say('This is the 1k resistor, it sets the corner at ~160 Hz.')")
        await pg.wait_for_timeout(400)
        await pg.screenshot(path="out/s1.png")
        # human: undo with Ctrl+Z on the canvas
        await pg.mouse.click(600, 600)
        await pg.keyboard.press("Control+z")
        await pg.wait_for_timeout(600)
        print("AFTER UNDO parts", await pg.evaluate("agent.status()"))
        print("CHANGES", await pg.evaluate("agent.changes()"))
        print("ACT", await pg.evaluate("agent.activity()"))
        await b.close()
asyncio.run(main())
