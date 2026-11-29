import asyncio, json, os
from playwright.async_api import async_playwright
files = sorted(os.listdir("../site/circuitjs/circuits"))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1200,"height":800})
        await pg.goto("http://localhost:8765/index.html?startCircuit=lrc.txt")
        await pg.wait_for_function("window.agent && window.__app"); await pg.evaluate("agent.ready")
        res = await pg.evaluate("""async (files)=>{
          const out={};
          for (const f of files) {
            let t; try { t = await (await fetch('circuitjs/circuits/'+f)).text(); } catch(e){continue}
            try { await __app.loader.readCircuit(t, 0); } catch(e) { continue }
            const d = __app.dumpCircuit(false).split('\\n').map(s=>s.trim()).filter(s=>s.startsWith('<')&&!s.startsWith('<cir')&&!s.startsWith('</'));
            const L = __app.elmList;
            for (let i=0;i<L.length && i<d.length;i++){
              const tag = d[i].match(/^<(\\S+)/)[1];
              const cls = L[i].getClassName();
              const key = tag+'|'+cls;
              if(!out[key]) out[key]={line:d[i], file:f, n:0};
              out[key].n++;
            }
          }
          return out;}""", files)
        json.dump(res, open("out/tags.json","w"), indent=1)
        await b.close()
asyncio.run(main())
