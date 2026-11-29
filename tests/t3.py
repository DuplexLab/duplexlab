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
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        await pg.wait_for_timeout(500)
        print("status0", await pg.evaluate("agent.status()"))
        await pg.evaluate("async (t)=> await agent.setCircuit(t,'built RC low-pass')", RC)
        await pg.wait_for_timeout(300)
        print("status1", await pg.evaluate("agent.status()"))
        # human: hover resistor #1 and press Delete
        pos = await pg.evaluate("""(()=>{const ce=__app.elmList[1],T=__app.transform,r=__app.ui.cv.getBoundingClientRect();
           return [r.left+((ce.x+ce.x2)/2)*T[0]+T[4], r.top+((ce.y+ce.y2)/2)*T[3]+T[5]]})()""")
        await pg.mouse.move(pos[0], pos[1]); await pg.wait_for_timeout(200)
        await pg.keyboard.press("Delete"); await pg.wait_for_timeout(1500)
        print("status2", await pg.evaluate("agent.status()"))
        print("changes", await pg.evaluate("agent.changes()"))
        print("activity", await pg.evaluate("agent.activity(3)"))
        print("probe label", await pg.evaluate("agent.probe('out')"))
        print("probe net", await pg.evaluate("agent.probe('net 2')"))
        print("probe xy", await pg.evaluate("agent.probe({x:256,y:176})"))
        await pg.evaluate("agent.pause()")
        print("step", await pg.evaluate("agent.step(10)"), await pg.evaluate("agent.status().running"))
        try: print(await pg.evaluate("agent.probe(99)"))
        except Exception as e: print("ERR ok:", str(e).split("\n")[0][:120])
        try: print(await pg.evaluate("agent.record(['Q(x)'],0.01)"))
        except Exception as e: print("ERR ok:", str(e).split("\n")[0][:140])
        r = await pg.evaluate("agent.setCircuit('this is not a circuit')")
        print("garbage set", r)
        await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(400)
        print("after undo parts", await pg.evaluate("agent.parts().map(p=>p.type).join(',')"))
        await b.close()
asyncio.run(main())
