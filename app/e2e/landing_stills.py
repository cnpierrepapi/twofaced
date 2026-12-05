"""Stills of the landing page. python -I e2e/landing_stills.py <out_dir> [base_url]"""
import sys
from playwright.sync_api import sync_playwright
out = sys.argv[1]; base = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:5173/"
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    for name, w, h in [("landing-desktop", 1440, 900), ("landing-wide", 1920, 1080), ("landing-mobile", 390, 844)]:
        pg = b.new_page(viewport={"width": w, "height": h}); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.goto(base + "?stills"); pg.wait_for_function("window.__ready === true", timeout=30000); pg.wait_for_timeout(2500)
        pg.screenshot(path=f"{out}/{name}.png")
        scroll = pg.evaluate("[document.documentElement.scrollHeight, innerHeight]")
        # hover a character for the name card
        pt = pg.evaluate("(() => { const c = window.__city; for (const w of (window.__walletsForStills||[])) { const s = c.screenOf(w); if (s) return s } return null })()")
        print(name, "errors:", errs[:3], "| page height vs window:", scroll)
        pg.close()
    b.close()
