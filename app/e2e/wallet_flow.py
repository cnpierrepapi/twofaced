# The wallet flow, end to end, in a real browser against the live devnet game. A test wallet plugs into the page the
# same way Phantom does (the Solana "wallet standard"), and signs with a throwaway devnet key held by this script.
# Money flow of 6 Dec (shuttle): first add (no fee), a later add and take-outs through MagicBlock's shuttle (0.003 SOL
# each), a bluff + LIAR call, a take-out WITH the bet riding, take out all, come back and add again. Every add and
# take-out is checked against the wallet's lamports on Solana, exact to the lamport. With a third argument (a wallet
# with money parked on an unmerged shuttle) it also tests the Recover box. Screenshots go to shots/wallet/.
# Nothing here ever prints key material.
#
#   python e2e/wallet_flow.py http://localhost:8790 <fresh wallet key.json> [<wallet with parked money key.json>]
import base64, json, os, re, sys, time, urllib.request
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "https://app.twofaced.fun"
KEY = sys.argv[2] if len(sys.argv) > 2 else "C:/Users/user/secrets/twofaced/devnet/test-players/e2e.json"
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "shots", "wallet")
os.makedirs(OUT, exist_ok=True)

A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
def b58(b: bytes) -> str:
    n = int.from_bytes(b, "big"); s = ""
    while n: n, r = divmod(n, 58); s = A[r] + s
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + s

PARKED_KEY = sys.argv[3] if len(sys.argv) > 3 else None
RPC = re.match(r"https?://[^/]+", URL).group(0) + "/rpc"  # balances through the app's own /rpc pass-through
FEE, TXFEE = 3_000_000, 5_000

class W:  # the test wallet the page talks to (swapped between runs)
    sk = None; pub = b""; address = ""
def use_key(path):
    secret = bytes(json.load(open(path)))  # 64 bytes: seed + public key
    W.sk = Ed25519PrivateKey.from_private_bytes(secret[:32]); W.pub = secret[32:]; W.address = b58(W.pub)

def lamports():
    req = urllib.request.Request(RPC, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "getBalance", "params": [W.address, {"commitment": "confirmed"}]}).encode(), headers={"content-type": "application/json", "user-agent": "Mozilla/5.0 (e2e test)"})
    for i in range(5):
        try: return json.load(urllib.request.urlopen(req, timeout=20))["result"]["value"]
        except Exception: time.sleep(2 * (i + 1))
    raise RuntimeError("getBalance failed")

def sign_message(b64: str) -> str:
    return base64.b64encode(W.sk.sign(base64.b64decode(b64))).decode()

def compact(buf: bytes, i: int):
    n = 0; shift = 0
    while True:
        b = buf[i]; i += 1; n |= (b & 0x7F) << shift; shift += 7
        if not b & 0x80: return n, i

def sign_tx(b64: str) -> str:
    tx = bytearray(base64.b64decode(b64))
    nsig, i = compact(tx, 0)
    msg = bytes(tx[i + 64 * nsig:])
    m = 1 if msg[0] & 0x80 else 0  # versioned message prefix
    required = msg[m]
    nkeys, k = compact(msg, m + 3)
    keys = [msg[k + 32 * j: k + 32 * (j + 1)] for j in range(nkeys)]
    idx = keys[:required].index(W.pub)
    tx[i + 64 * idx: i + 64 * (idx + 1)] = W.sk.sign(msg)
    return base64.b64encode(bytes(tx)).decode()

WALLET_JS = """
(() => {
  const address = __ADDR__, pk = Uint8Array.from(__PUB__);
  const icon = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#ffcc4d"/></svg>');
  const b64e = (u) => btoa(String.fromCharCode(...u));
  const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const account = { address, publicKey: pk, chains: ['solana:devnet', 'solana:mainnet'], features: ['solana:signTransaction', 'solana:signMessage'] };
  let accounts = [];
  const listeners = { change: [] };
  const wallet = {
    version: '1.0.0', name: 'TF Test Wallet', icon, chains: ['solana:devnet', 'solana:mainnet'],
    get accounts() { return accounts },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { accounts = [account]; listeners.change.forEach((f) => f({ accounts })); return { accounts } } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { accounts = []; listeners.change.forEach((f) => f({ accounts })) } },
      'standard:events': { version: '1.0.0', on: (e, f) => { (listeners[e] ||= []).push(f); return () => { listeners[e] = listeners[e].filter((x) => x !== f) } } },
      'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signTransaction: async (...inputs) => Promise.all(inputs.map(async ({ transaction }) => ({ signedTransaction: b64d(await window.__tfSignTx(b64e(transaction))) }))) },
      'solana:signMessage': { version: '1.0.0',
        signMessage: async (...inputs) => Promise.all(inputs.map(async ({ message }) => ({ signedMessage: message, signature: b64d(await window.__tfSignMessage(b64e(message))) }))) },
    },
  };
  const cb = ({ register }) => register(wallet);
  window.addEventListener('wallet-standard:app-ready', ({ detail }) => cb(detail));
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: cb })) } catch (e) {}
})();
"""
def wallet_js(): return WALLET_JS.replace("__ADDR__", json.dumps(W.address)).replace("__PUB__", json.dumps(list(W.pub)))

results, errors, throttled = [], [], {}
def check(ok, what):
    results.append(("PASS" if ok else "FAIL", what)); print(("PASS " if ok else "FAIL ") + what, flush=True)

def clear_status(page):
    """Dismiss the last result first, so an old "Done" is never read as this step's."""
    for btn in page.locator(".txstatus .txclose").all():
        try: btn.click(timeout=2000)
        except Exception: pass

def wait_status(page, word, timeout=120):
    """Wait for the money/transaction status line to say Done (or an error)."""
    time.sleep(1)
    t0 = time.time()
    while time.time() - t0 < timeout:
        txt = " | ".join(page.locator(".txstatus").all_inner_texts())
        if "Done" in txt and word in txt: return txt
        if any(w in txt for w in ["did not go through", "Not enough", "timed out", "closed the wallet", "first", "more than", "needs a little", "slow"]): return txt
        time.sleep(1)
    return "TIMEOUT " + " | ".join(page.locator(".txstatus").all_inner_texts())

def in_play(page):
    t = page.locator(".mp-bal div").first.locator("b").inner_text()
    m = re.match(r"([\d.,]+) SOL", t)
    return float(m.group(1).replace(",", "")) if m else None

def wait_in_play(page, want, what, timeout=90):
    """The panel refreshes every 20 s and right after each action; wait until 'in play' shows the amount."""
    t0 = time.time(); got = None
    while time.time() - t0 < timeout:
        got = in_play(page)
        if got is not None and abs(got - want) < 1e-6: check(True, f"{what}: in play shows {want} SOL after {int(time.time() - t0)} s"); return
        time.sleep(2)
    check(False, f"{what}: in play wanted {want}, shows {got}")

def wait_lamports(want, what, timeout=60):
    t0 = time.time(); got = None
    while time.time() - t0 < timeout:
        got = lamports()
        if got == want: check(True, f"{what}: wallet exact ({want} lamports)"); return
        time.sleep(2)
    check(False, f"{what}: wallet wanted {want}, has {got} (diff {None if got is None else got - want})")

def panel_form(page, i): return page.locator(".moneypanel form").nth(i)
def money_open(page):
    if not page.locator(".moneypanel").count(): page.locator(".walletwrap .wallet").click()
def money_close(page):
    if page.locator(".moneypanel").count(): page.locator(".moneypanel .mp-head .txclose").click()

def add(page, amt, word_in_cost, label):
    money_open(page)
    panel_form(page, 0).locator("input").fill(str(amt))
    cost = " ".join(page.locator(".moneypanel .why").all_inner_texts())
    check(word_in_cost in cost, f"{label}: the fee line says '{word_in_cost}' before signing")
    clear_status(page)
    panel_form(page, 0).get_by_role("button", name="Add").click()
    s = wait_status(page, "add SOL", 180); check("Done" in s, f"{label}: {s[:120]}")
    panel_form(page, 0).locator("input").fill("")

def take_out(page, amt, label):
    money_open(page)
    clear_status(page)
    if amt == "all": panel_form(page, 1).get_by_role("button", name="All").click()
    else:
        panel_form(page, 1).locator("input").fill(str(amt))
        cost = " ".join(page.locator(".moneypanel .why").all_inner_texts())
        check("0.003 SOL transfer fee comes from your wallet" in cost, f"{label}: the fee line is shown before signing")
        panel_form(page, 1).get_by_role("button", name="Take out").click()
    s = wait_status(page, "take out SOL", 180); check("Done" in s, f"{label}: {s[:120]}")
    if amt != "all": panel_form(page, 1).locator("input").fill("")

def open_page(b, key, vp=None):
    use_key(key)
    ctx = b.new_context(viewport=vp or {"width": 1440, "height": 900})
    ctx.add_init_script(wallet_js())
    page = ctx.new_page()
    page.expose_function("__tfSignMessage", sign_message)
    page.expose_function("__tfSignTx", sign_tx)
    page.on("console", lambda m: m.type == "error" and (errors.append(m.text[:400]), print("CONSOLE", m.text[:400], flush=True)))
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    def on_resp(r):
        if r.status == 429:
            k = re.sub(r"[?].*", "", r.url); throttled[k] = throttled.get(k, 0) + 1
    page.on("response", on_resp)
    page.goto(URL, wait_until="networkidle")
    page.wait_for_selector(".market", timeout=30000)
    if page.locator(".help-modal, [role=dialog]").count():
        page.get_by_role("button", name="Close").first.click(); time.sleep(0.5)
    page.get_by_role("button", name="Connect wallet").click()
    page.get_by_text("TF Test Wallet").first.click()
    page.wait_for_selector("text=Sign in to play", timeout=15000)
    page.get_by_role("button", name="Sign in to play").click()
    page.wait_for_selector(".walletwrap .wallet", timeout=30000)
    check(True, f"connect + sign in ({W.address[:6]})")
    return ctx, page

with sync_playwright() as p:
    b = p.chromium.launch()
    # ---------------- main flow on a fresh wallet
    ctx, page = open_page(b, KEY)
    money_open(page)
    page.screenshot(path=f"{OUT}/1-money-fresh.png")
    l0 = lamports()
    add(page, 0.03, "No transfer fee on your first add", "first add 0.03 SOL (no shuttle)")
    l1 = lamports(); spent = l0 - l1 - 30_000_000
    check(0 <= spent < 10_000_000, f"first add: wallet paid 0.03 SOL + {spent} lamports of one-time set-up (seat, accounts, tx fees)")
    wait_in_play(page, 0.03, "first add")

    l = lamports()
    page.screenshot(path=f"{OUT}/2-after-first-add.png")
    panel_form(page, 0).locator("input").fill("0.01"); time.sleep(0.3)
    page.screenshot(path=f"{OUT}/3-fee-before-add.png")
    add(page, 0.01, "plus the 0.003 SOL transfer fee", "second add 0.01 SOL (shuttle)")
    wait_lamports(l - 10_000_000 - FEE - TXFEE, "second add: 0.01 + 0.003 fee + tx fee")
    wait_in_play(page, 0.04, "second add")

    l = lamports()
    take_out(page, 0.01, "take out 0.01 before betting (shuttle)")
    wait_lamports(l + 10_000_000 - FEE - TXFEE, "take-out 0.01: lands as plain SOL, minus fee + tx fee")
    wait_in_play(page, 0.03, "take-out 0.01")
    money_close(page)

    # place a bluff on the first SOL table that is taking bets, then call someone out
    page.get_by_role("button", name="Place your bluff").first.click()
    panel = page.locator(".betpanel").first
    # every market names its sides (OVER/UNDER, HOLDS/FALLS, ...): real = side 1, public call = side 2 (a bluff)
    panel.get_by_role("radiogroup", name="Real side").get_by_role("radio").first.click()
    panel.get_by_role("radiogroup", name="Your call").get_by_role("radio").last.click()
    panel.locator(".chip").first.click()
    chip = panel.locator(".chip").first.inner_text()
    clear_status(page)
    panel.locator("button.place").click()
    s = wait_status(page, "place your bluff", 120); check("Done" in s, f"place your bluff ({chip}): {s[:120]}")
    time.sleep(3)
    page.screenshot(path=f"{OUT}/4-bet-in.png")
    # the table opens by itself once the bet shows in its roster (live feed, a few seconds)
    liar = page.locator("button.act.liar:not([disabled])").first
    t0 = time.time()
    while time.time() - t0 < 30 and not liar.count(): time.sleep(1)
    check(page.locator(".table-exp.open").count() > 0, f"the table opened by itself after the bet ({int(time.time() - t0)} s)")
    if liar.count():
        clear_status(page); liar.click(); s = wait_status(page, "call LIAR", 90); check("Done" in s, f"call LIAR: {s[:120]}")
    else: check(False, "call LIAR: no enabled LIAR button (table may be empty)")

    # with the bet riding: take-out works now (the game account never leaves the rollup)
    money_open(page)
    time.sleep(2)
    before = in_play(page)
    l = lamports()
    take_out(page, 0.005, "take out 0.005 WITH the bet riding")
    wait_lamports(l + 5_000_000 - FEE - TXFEE, "take-out with bet riding")
    if before is not None: wait_in_play(page, round(before - 0.005, 9), "take-out with bet riding")
    page.screenshot(path=f"{OUT}/5-out-with-bet.png")

    l = lamports(); have = in_play(page)
    take_out(page, "all", "take out ALL")
    if have is not None: wait_lamports(l + round(have * 1e9) - FEE - TXFEE, "take out all")
    wait_in_play(page, 0, "take out all")

    l = lamports()
    add(page, 0.01, "plus the 0.003 SOL transfer fee", "come back: add 0.01 again (shuttle)")
    wait_lamports(l - 10_000_000 - FEE - TXFEE, "come back add")
    wait_in_play(page, 0.01, "come back add")
    page.screenshot(path=f"{OUT}/6-came-back.png")
    ctx.close()

    # ---------------- recover money parked on an unmerged shuttle
    if PARKED_KEY:
        ctx, page = open_page(b, PARKED_KEY)
        money_open(page)
        t0 = time.time()
        while time.time() - t0 < 150 and not page.locator(".mp-parked").count(): time.sleep(2)
        found = page.locator(".mp-parked").count() > 0
        check(found, f"recover: the parked money shows up in the panel after {int(time.time() - t0)} s")
        page.screenshot(path=f"{OUT}/7-parked.png")
        if found:
            txt = page.locator(".mp-parked").first.inner_text()
            check("0.01 SOL" in txt, f"recover: it names the amount: {txt[:90]!r}")
            l = lamports()
            clear_status(page); page.locator(".mp-parked button").first.click()
            s = wait_status(page, "recover SOL", 120); check("Done" in s, f"recover: {s[:120]}")
            got = lamports() - l
            check(got >= 10_000_000 - TXFEE, f"recover: wallet got {got} lamports back (0.01 + shuttle rent - tx fee)")
            time.sleep(2)
            check(page.locator(".mp-parked").count() == 0, "recover: the box is gone")
            page.screenshot(path=f"{OUT}/8-recovered.png")
        ctx.close()

    # ---------------- mobile look of the money panel
    ctx, page = open_page(b, KEY, {"width": 390, "height": 844})
    money_open(page); time.sleep(3)
    panel_form(page, 0).locator("input").fill("0.02"); time.sleep(0.3)
    page.screenshot(path=f"{OUT}/9-mobile-money.png")
    ctx.close()
    b.close()

print("429 responses by address:", json.dumps(throttled), flush=True)
errors = [e for e in errors if "429" not in e]  # counted above by address
check(not errors, f"no page errors ({len(errors)}): {errors[:3]}")
print(json.dumps({"results": results, "pass": sum(r[0] == "PASS" for r in results), "fail": sum(r[0] == "FAIL" for r in results)}, indent=1))
