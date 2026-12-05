"""Stills of the character bench. python -I e2e/lab_stills.py <out_dir> [base_url]"""
import sys
from playwright.sync_api import sync_playwright
out = sys.argv[1]; base = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:5174/lab.html"
shots = [("chars-close", "?view=close", 1600, 900), ("chars-walk", "?view=close&walk=1&t=0.55", 1600, 900),
         ("chars-back", "?view=back", 1600, 900), ("chars-exposed", "?view=close&exposed=1", 1600, 900),
         ("chars-far", "?view=far", 1600, 900)]
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    for name, q, w, h in shots:
        pg = b.new_page(viewport={"width": w, "height": h}); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
        pg.goto(base + q); pg.wait_for_function("window.__ready === true", timeout=20000); pg.wait_for_timeout(300)
        pg.screenshot(path=f"{out}/{name}.png"); print(name, errs[:2]); pg.close()
    b.close()
