# The admin move page on DEVNET with a stand-in Phantom (signs with a key file, like the phone would).
#   python e2e/approve_flow.py <plan.json> <phone key file> <clean|guard> <shots dir>
# clean = the wallet signs it as it is; guard = the wallet adds a real Lighthouse check first, like Phantom does.
# Needs `npm run build`. Starts its own server on devnet. Walks every state, then approves for real (devnet only).
import json, os, subprocess, sys, tempfile, time, urllib.request
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from playwright.sync_api import sync_playwright

plan_file, key_file, mode, shots = sys.argv[1:5]
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
plan = json.load(open(plan_file))
assert plan["network"] == "devnet", "devnet only"
key = Ed25519PrivateKey.from_private_bytes(bytes(json.load(open(key_file))[:32]))
PORT = 8797
URL = f"http://127.0.0.1:{PORT}/approve.html"
PLAN_OUT = os.path.join(APP, "dist", "approve.json")
os.makedirs(shots, exist_ok=True)
fails = 0
def ok(c, m):
    global fails
    print(("PASS " if c else "FAIL ") + m, flush=True)
    fails += 0 if c else 1

STAND_IN = """(o) => { window.__mode = o.mode; window.__who = o.who; const key = (s) => ({ toBase58: () => s });
  const w = { isPhantom: true, publicKey: null,
    async connect() { if (window.__mode === 'noconnect') throw { code: 4001 }; w.publicKey = key(window.__who); return { publicKey: w.publicKey } },
    async disconnect() { w.publicKey = null },
    async signTransaction(t) {
      if (window.__mode === 'decline') throw { code: 4001 };
      const I = t.instructions[0].constructor;
      const guard = '0604030' + '0' + 'e803000000000000' + '04' + '030000' + '01000000000000000000';
      if (window.__mode === 'guard') t.add(new I({ programId: new t.feePayer.constructor('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'), keys: [{ pubkey: t.feePayer, isSigner: true, isWritable: false }], data: t.instructions[3].data.constructor.from(guard, 'hex') }));
      if (window.__mode === 'evil') t.instructions.splice(4, 1);
      t._message = undefined; t._json = undefined;
      const sig = await window.__sign(Array.from(t.serializeMessage()));
      t.addSignature(t.feePayer, t.instructions[3].data.constructor.from(sig)); return t } };
  window.phantom = { solana: w } }"""

env = {**os.environ, "PORT": str(PORT), "NETWORK": "devnet", "DATA_DIR": tempfile.mkdtemp(prefix="tf-approve-")}
json.dump(plan, open(PLAN_OUT, "w"))
srv = subprocess.Popen(["node", "--import", "tsx", "server/index.ts"], cwd=APP, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try: urllib.request.urlopen(f"http://127.0.0.1:{PORT}/healthz", timeout=2); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch()
        def page(wallet=None, who=None, size=(390, 844), fake=None):
            c = b.new_context(viewport={"width": size[0], "height": size[1]}, device_scale_factor=2)
            pg = c.new_page(); pg.errors = []
            pg.on("pageerror", lambda e: pg.errors.append(str(e))); pg.rpc = []
            pg.on("response", lambda r: pg.rpc.append(r.status) if "/rpc" in r.url else None)
            pg.expose_function("__sign", lambda m: list(key.sign(bytes(m))))
            if wallet: pg.add_init_script(f"({STAND_IN})({json.dumps({'mode': wallet, 'who': who or plan['newAdmin']})})")
            if fake: pg.route("**/approve.json*", lambda r: r.fulfill(status=200, content_type=fake[0], body=fake[1]))
            pg.goto(URL); return pg
        title = lambda pg: pg.inner_text("#title")
        shot = lambda pg, n: pg.screenshot(path=os.path.join(shots, f"{n}.png"))
        def until(pg, js, t=40000):
            try: pg.wait_for_function(js, timeout=t)
            except Exception: print("STUCK waiting for", js, "| page says:", pg.inner_text("main").replace("\n", " / ")[:700], "| errors", pg.errors, "| rpc", pg.rpc[-4:], flush=True); raise

        # the server answers unknown paths with the app page, so "no plan" = HTML
        pg = page(fake=("text/html", "<!doctype html>")); until(pg, "document.getElementById('title').textContent !== 'Checking the game'")
        ok(title(pg) == "Nothing to approve", "no plan on the server: nothing to approve"); pg.context.close()

        pg = page("clean", fake=("application/json", json.dumps({**plan, "newAdmin": plan["keeper"]}))); until(pg, "document.getElementById('title').textContent !== 'Checking the game'")
        ok(title(pg) == "Do not approve this" and pg.is_hidden("#go"), "tampered plan: refused, no button"); pg.context.close()

        pg = page(); until(pg, "!document.getElementById('open').hidden")
        ok(pg.get_attribute("#open", "href").startswith("https://phantom.app/ul/browse/http"), "no wallet: link into Phantom"); shot(pg, "1-no-wallet"); pg.context.close()
        pg = page(size=(1440, 900)); until(pg, "!document.getElementById('open').hidden"); shot(pg, "1-no-wallet-desktop"); pg.context.close()

        pg = page("clean", plan["oldAdmin"]); until(pg, "document.getElementById('go').textContent === 'Connect Phantom'")
        shot(pg, "2-connect"); pg.click("#go"); until(pg, "document.getElementById('status').className === 'bad'")
        ok("Switch Phantom" in pg.inner_text("#status"), "wrong wallet: told which one to use"); shot(pg, "3-wrong-wallet"); pg.context.close()

        for m, want in (("decline", "You declined"), ("evil", "not this approval")):
            pg = page(m); until(pg, "document.getElementById('go').textContent === 'Connect Phantom'"); pg.click("#go")
            until(pg, "document.getElementById('go').textContent === 'Approve in Phantom'"); pg.click("#go")
            until(pg, "document.getElementById('status').className === 'bad'")
            ok(want in pg.inner_text("#status") and "Nothing was changed" in pg.inner_text("#status"), f"{m}: {pg.inner_text('#status')}"); shot(pg, f"4-{m}"); pg.context.close()

        pg = page("clean"); pg.route("**/rpc", lambda r: r.abort()); pg.goto(URL)
        until(pg, "document.getElementById('go').textContent === 'Try again'", 90000)
        ok("did not answer" in pg.inner_text("#status"), "network down: says so, offers Try again"); pg.context.close()

        pg = page(mode); until(pg, "document.getElementById('go').textContent === 'Connect Phantom'"); pg.click("#go")
        until(pg, "document.getElementById('go').textContent === 'Approve in Phantom'"); shot(pg, "5-ready"); pg.click("summary"); shot(pg, "5-ready-open")
        seen = lambda: pg.evaluate("(() => { const r = document.getElementById('go').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight })()")
        ok(seen(), "the approve button stays on screen with the details open")
        pg.set_viewport_size({"width": 360, "height": 560}); ok(seen(), "and on a small phone screen"); shot(pg, "5-ready-small"); pg.set_viewport_size({"width": 390, "height": 844})
        ok(pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), "390 px wide: nothing runs off the side"); pg.click("#go")
        if mode == "guard":
            until(pg, "!document.getElementById('handoff').hidden")
            text = pg.input_value("#text"); ok(text.startswith("TFMOVE1:"), f"wallet changed it: text to hand over ({len(text)} characters), not sent"); shot(pg, "6-handoff"); ok(seen() and pg.inner_text("#go") == "Copy the text", "the copy button is on screen")
            tf = os.path.join(shots, "handoff.txt"); open(tf, "w").write(text[:200] + "\n" + text[200:])
            r = subprocess.run("npx tsx scripts/adminmove.ts cosign --send", shell=True, cwd=APP, env={**os.environ, "PLAN": plan_file, "TEXT": tf}, capture_output=True, text=True)
            print("   ", (r.stdout + r.stderr).strip().replace("\n", "\n    ")); ok(r.returncode == 0, "old admin checked it, signed and sent")
        until(pg, "document.getElementById('title').textContent === 'You are the admin'", 90000)
        ok(True, "page read the new admin back from the chain"); shot(pg, "7-done"); ok(not pg.errors, f"no page errors {pg.errors}"); pg.context.close()

        pg = page("clean"); until(pg, "document.getElementById('title').textContent !== 'Checking the game'")
        ok(title(pg) == "You are the admin" and pg.is_hidden("#go"), "opened again: already done, no button"); pg.context.close()
        b.close()
finally:
    srv.kill()
    if os.path.exists(PLAN_OUT): os.remove(PLAN_OUT)
print("ALL PASS" if not fails else f"{fails} FAIL"); sys.exit(1 if fails else 0)
