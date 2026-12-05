# Screenshots of the stats pages (desktop 1440x900 + mobile 390x844) against a local server. Usage:
#   python e2e/stats_shots.py http://app.localhost:8791 <wallet> <slot> <round> <outdir>
import sys, os
from playwright.sync_api import sync_playwright
base, wallet, slot, rnd, out = sys.argv[1:6]
os.makedirs(out, exist_ok=True)
pages = [("board", "/board"), ("board-bettors", "/board?tab=bettors&w=all"), ("player", f"/p/{wallet}"), ("round", f"/r/{slot}/{rnd}"), ("tables", "/")]
errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    for vw, vh, tag in [(1440, 900, "d"), (390, 844, "m")]:
        ctx = b.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=1)
        ctx.add_init_script("localStorage.setItem('twofaced.guide.seen','1')")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.on("console", lambda m: m.type == "error" and errors.append(m.text))
        for name, path in pages:
            pg.goto(base + path, wait_until="networkidle")
            pg.wait_for_timeout(1200)
            pg.screenshot(path=f"{out}/{name}-{tag}.png")
            pg.screenshot(path=f"{out}/{name}-{tag}-full.png", full_page=True)
            ow = pg.evaluate("document.documentElement.scrollWidth > window.innerWidth")
            if ow: errors.append(f"horizontal overflow on {name} {tag}")
        # click-through: board -> first reader -> first recent round
        pg.goto(base + "/board", wait_until="networkidle"); pg.wait_for_timeout(800)
        pg.locator(".sp-who").first.click(); pg.wait_for_timeout(1200)
        assert "/p/" in pg.url, pg.url
        pg.locator(".rr").first.click(); pg.wait_for_timeout(1200)
        assert "/r/" in pg.url, pg.url
        pg.go_back(); pg.wait_for_timeout(600)
        assert "/p/" in pg.url, "back button"
        ctx.close()
    b.close()
print("errors:", errors or "none")
