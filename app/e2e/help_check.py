"""Browser checks for the help button and the how-to-play guide.

Run against a running app: python -I e2e/help_check.py http://localhost:5173/
Exit code 0 = all pass.
"""
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173/app.html"
fails = []


def check(name, ok):
    print(("PASS " if ok else "FAIL ") + name)
    if not ok:
        fails.append(name)


with sync_playwright() as p:
    b = p.chromium.launch()
    for label, w, h in [("desktop", 1440, 900), ("mobile", 390, 844)]:
        ctx = b.new_context(viewport={"width": w, "height": h})
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        # hold the live feed so the loading state is visible first
        pg.route("**/api/live", lambda route: route.abort())
        pg.goto(URL)
        pg.wait_for_timeout(800)
        guide = pg.get_by_role("dialog", name="How to play")
        check(f"{label}: guide opens on the first visit", guide.is_visible())
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(300)
        check(f"{label}: Esc closes the guide", not guide.is_visible())
        help_btn = pg.get_by_role("button", name="Help")
        check(f"{label}: help button shows while loading", help_btn.is_visible())

        # now with live data
        pg.unroute("**/api/live")
        pg.reload()
        pg.wait_for_timeout(5000)
        check(f"{label}: guide stays closed on the next visit", not guide.is_visible())
        check(f"{label}: help button shows with live data", help_btn.is_visible())
        box = help_btn.bounding_box()
        check(f"{label}: help button is at least 48px", box is not None and box["width"] >= 48 and box["height"] >= 48)
        pg.mouse.wheel(0, 3000)
        pg.wait_for_timeout(300)
        check(f"{label}: help button stays on screen after scrolling", help_btn.is_visible() and help_btn.bounding_box()["y"] < h)
        help_btn.click()
        pg.wait_for_timeout(300)
        check(f"{label}: help button opens the guide", guide.is_visible())
        guide.get_by_role("button", name="Close").click()
        pg.wait_for_timeout(300)
        check(f"{label}: the close button closes it", not guide.is_visible())
        check(f"{label}: focus returns to the help button", pg.evaluate("document.activeElement?.getAttribute('aria-label')") == "Help")
        check(f"{label}: no page errors", not errs)
        ctx.close()
    b.close()

print(f"\n{'ALL PASS' if not fails else str(len(fails)) + ' FAILED'}")
sys.exit(1 if fails else 0)
