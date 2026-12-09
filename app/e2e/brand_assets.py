"""Builds the favicon set and the link-preview images (code only, rendered in Chromium).
python -I e2e/brand_assets.py <public_dir> [landing_url]
  favicon.svg, favicon-32.png, apple-touch-icon.png (180), icon-192.png, icon-512.png,
  og-landing-v2.jpg (the live voxel island, 1200x630), og-app-v2.jpg (brand card, 1200x630)
  (v2 9 Dec: the CoinGecko markets; v1 still said SOL/BTC/WIF. A new name makes X and Telegram fetch it again.)"""
import sys, os, io
from playwright.sync_api import sync_playwright
from PIL import Image
out = sys.argv[1]
landing = sys.argv[2] if len(sys.argv) > 2 else "https://twofaced.fun/"

# The mask from the app (left face lime, right face pink, slanted seam), on the dark tile.
def mask_svg(tile=True, r=0):
    bg = f'<rect width="64" height="64" rx="{r}" fill="#08080b"/>' if tile else ''
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{bg}
<defs><clipPath id="l"><polygon points="0,0 36,0 28,64 0,64"/></clipPath><clipPath id="r"><polygon points="36,0 64,0 64,64 28,64"/></clipPath></defs>
<ellipse cx="32" cy="33" rx="25" ry="27" fill="#c6ff3d" clip-path="url(#l)"/>
<ellipse cx="32" cy="33" rx="25" ry="27" fill="#ff3d8b" clip-path="url(#r)"/>
<ellipse cx="21.5" cy="27" rx="4.2" ry="3.4" fill="#08080b"/><ellipse cx="42.5" cy="27" rx="4.2" ry="3.4" fill="#08080b"/>
<path d="M17 43 Q24 48 30 44" stroke="#08080b" stroke-width="3.4" fill="none" stroke-linecap="round"/>
<path d="M35 45 L47 41" stroke="#08080b" stroke-width="3.4" stroke-linecap="round"/></svg>'''

open(os.path.join(out, "favicon.svg"), "w").write(mask_svg(tile=True, r=14))

CARD = '''<html><head><link href="https://fonts.googleapis.com/css2?family=Anton&family=Inter+Tight:wght@600;800&display=swap" rel="stylesheet">
<style>body{margin:0;width:1200px;height:630px;background:#08080b;color:#f2f0ea;font-family:'Inter Tight';overflow:hidden;position:relative}
.glow{position:absolute;inset:0;background:radial-gradient(700px 420px at -5% -10%,rgba(198,255,61,.22),transparent 60%),radial-gradient(700px 500px at 105% 0%,rgba(255,61,139,.24),transparent 60%)}
.wm{position:absolute;left:70px;top:70px;font-family:Anton;font-size:190px;line-height:.86;letter-spacing:-2px}
.two{color:#c6ff3d;display:block}.faced{color:#ff3d8b;display:block;margin-left:.34em}
.line{position:absolute;left:74px;bottom:70px;font-weight:800;font-size:46px;line-height:1.05;letter-spacing:-.5px}
.line em{font-style:normal;background:#ff3d8b;color:#fff;padding:0 .15em}
.sub{position:absolute;right:70px;bottom:78px;width:330px;text-align:right;color:#9a98a6;font-size:24px;font-weight:600;line-height:1.3}
.mask{position:absolute;right:70px;top:60px;width:300px;height:300px}
.tag{position:absolute;right:70px;top:380px;font:700 18px 'JetBrains Mono',monospace;letter-spacing:3px;color:#ffcc4d}</style></head>
<body><div class="glow"></div><div class="wm"><span class="two">TWO</span><span class="faced">FACED</span></div>
<div class="mask">MASK</div><div class="tag">THE FIRST BLUFFING PREDICTION MARKET</div>
<div class="line">Say one thing.<br><em>Bet another.</em></div>
<div class="sub">Catch the liars at the table, or be one.</div></body></html>'''.replace("MASK", mask_svg(tile=False))

def jpg(png_bytes, path, q=86):
    Image.open(io.BytesIO(png_bytes)).convert("RGB").save(path, "JPEG", quality=q, optimize=True, progressive=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"])
    pg = b.new_page(viewport={"width": 512, "height": 512})
    for size, name, rr in [(32, "favicon-32.png", 14), (180, "apple-touch-icon.png", 0), (192, "icon-192.png", 14), (512, "icon-512.png", 14)]:
        pg.set_viewport_size({"width": size, "height": size})
        pg.set_content(f'<html><body style="margin:0">{mask_svg(tile=True, r=rr).replace("<svg ", f"<svg width=\'{size}\' height=\'{size}\' ", 1)}</body></html>')
        pg.screenshot(path=os.path.join(out, name), omit_background=True)
    pg.set_viewport_size({"width": 1200, "height": 630})
    pg.set_content(CARD); pg.wait_for_timeout(1500)
    jpg(pg.screenshot(), os.path.join(out, "og-app-v2.jpg"))
    lp = b.new_page(viewport={"width": 1200, "height": 630})
    lp.add_init_script("localStorage.setItem('twofaced.guide.seen','1')")
    lp.goto(landing + "?stills"); lp.wait_for_function("window.__ready === true", timeout=40000); lp.wait_for_timeout(3000)
    # no live numbers in the picture: they go stale the day it's made (v1 showed "DEVNET" and a WIF reveal)
    lp.add_style_tag(content=".lp-live{display:none!important}"); lp.wait_for_timeout(500)
    jpg(lp.screenshot(), os.path.join(out, "og-landing-v2.jpg"))
    b.close()
for f in sorted(os.listdir(out)):
    print(f, os.path.getsize(os.path.join(out, f)), "bytes")
