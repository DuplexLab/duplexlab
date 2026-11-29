import asyncio
from playwright.async_api import async_playwright
X = open('t4.py').read().split('X = """')[1].split('"""')[0]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        await pg.evaluate("async (t)=> await agent.setCircuit(t,'CE amp',{fit:true})", X)
        await pg.wait_for_timeout(1500)
        print(await pg.evaluate("agent.changes()"))
        await b.close()
asyncio.run(main())
