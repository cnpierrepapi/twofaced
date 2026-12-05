"""Screenshots of the app's states for review. python -I e2e/shots.py <out_dir> [url]"""
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

out = sys.argv[1]
url = sys.argv[2] if len(sys.argv) > 2 else "http://localhost:5173/"
state = json.load(urllib.request.urlopen("http://127.0.0.1:8790/api/state"))
open_rounds = [r for r in state["rounds"] if r["status"] == "open" and r["lockTs"] - state["now"] > 25]
open_rounds.sort(key=lambda r: -len(r["players"]))
# a player in the busiest open round who has used 1-2 call-outs (shows picked + enabled rows)
me = None
for r in open_rounds:
    for p in r["players"]:
        if 0 < len(p["challenges"]) < 3:
            me = p["wallet"]; break
    if me: break
print("open rounds:", [(r["market"], len(r["players"])) for r in open_rounds], "viewing as:", me and me[:6])
seen = "localStorage.setItem('twofaced.guide.seen','1')"

with sync_playwright() as pw:
    b = pw.chromium.launch()
    def page(w, h, guide_seen=True):
        ctx = b.new_context(viewport={"width": w, "height": h})
        if guide_seen: ctx.add_init_script(seen)
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        return pg, errs
    # 1 first visit: the guide
    pg, errs = page(1440, 900, guide_seen=False); pg.goto(url); pg.wait_for_timeout(3000)
    pg.screenshot(path=f"{out}/guide-desktop.png"); print("guide", errs[:2])
    # 2 the board, nothing open
    pg, errs = page(1440, 900); pg.goto(url); pg.wait_for_timeout(5000)
    pg.screenshot(path=f"{out}/desktop-fold.png"); pg.screenshot(path=f"{out}/desktop-full.png", full_page=True); print("board", errs[:2])
    # 3 bet flow at step 2 then step 4 (no wallet)
    pg.get_by_role("button", name="Place your bluff").first.click(); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{out}/bet-step1.png")
    pg.get_by_role("radiogroup", name="Real side").first.get_by_role("radio", name="▲ UP").click()
    pg.get_by_role("radiogroup", name="Your call").first.get_by_role("radio", name="▼ DOWN").click()
    pg.get_by_role("button", name="$25").first.click(); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{out}/bet-step4.png"); print("flow", errs[:2])
    # 4 as a player with a bet: table open, LIAR/HONEST live
    if me:
        pg, errs = page(1440, 900); pg.goto(url + "?as=" + me); pg.wait_for_timeout(5000)
        pg.screenshot(path=f"{out}/as-player-fold.png"); print("as player", errs[:2])
    # 5 mobile
    pg, errs = page(390, 844); pg.goto(url); pg.wait_for_timeout(5000)
    pg.screenshot(path=f"{out}/mobile-fold.png"); pg.screenshot(path=f"{out}/mobile-full.png", full_page=True)
    pg.get_by_role("button", name="Place your bluff").first.click()
    pg.get_by_role("radiogroup", name="Real side").first.get_by_role("radio", name="▼ DOWN").click(); pg.wait_for_timeout(300)
    pg.get_by_role("radiogroup", name="Real side").first.scroll_into_view_if_needed()
    pg.screenshot(path=f"{out}/mobile-bet.png"); print("mobile", errs[:2])
    if me:
        pg, errs = page(390, 844); pg.goto(url + "?as=" + me); pg.wait_for_timeout(5000)
        pg.locator(".roster").first.scroll_into_view_if_needed(); pg.screenshot(path=f"{out}/mobile-as-player.png")
    b.close()
