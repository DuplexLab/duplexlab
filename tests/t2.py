import asyncio
from playwright.async_api import async_playwright
RC = """$ 1 0.000005 10 50 5 50
r 96 176 256 176 0 1000
g 256 304 256 336 0
"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app")
        await pg.evaluate("agent.ready"); await pg.wait_for_timeout(800)
        st = "({u: __app.undoManager.undoStack.length, r: __app.undoManager.redoStack.length, n: __app.elmList.length})"
        print("start", await pg.evaluate(st))
        await pg.evaluate("async (t)=> await agent.setCircuit(t)", RC)
        print("after set", await pg.evaluate(st))
        await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(300)
        print("after ctrl-z (no focus)", await pg.evaluate(st))
        await pg.evaluate("__app.undoManager.doUndo()"); await pg.wait_for_timeout(300)
        print("after doUndo", await pg.evaluate(st))
        await b.close()
asyncio.run(main())
