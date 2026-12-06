// Telegram alert tests: what is worth waking someone for, the rate limit, the down/up watch, and that the bot
// token never shows up in anything logged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Notifier, SiteWatch, Throttle, alertFor, redact, telegramSender } from "./alerts.js";

const NAMES = ["SOL", "BTC", "WIF"];
const ev = (type: string, f: Record<string, unknown> = {}) => ({ ts: 1_000, iso: "x", type, ...f });

test("every anomaly alerts, loud, naming the market", () => {
  const a = alertFor(ev("anomaly", { code: "money_mismatch", market: 0, slotId: 2, round: 9, detail: "payouts + fee + dust != pot" }), NAMES)!;
  assert.ok(a.loud);
  assert.match(a.text, /money_mismatch/);
  assert.match(a.text, /SOL/);
  assert.match(a.text, /round 9/);
  assert.ok(alertFor(ev("anomaly", { code: "keeper_low_sol", detail: "low" }), NAMES)!.loud);
});

test("a void with players alerts when the keeper was late or CoinGecko's data was broken (one-sided rounds and race ties are normal refunds)", () => {
  const v = (voidReason: string, players: number) => alertFor(ev("round_result", { market: 1, round: 4, result: "void", voidReason, players }), NAMES);
  assert.ok(v("late_lock", 3)?.loud);
  assert.ok(v("late_settle", 1)?.loud);
  assert.ok(v("bad_data", 2)?.loud);
  assert.equal(v("one_sided", 5), null);
  assert.equal(v("tie", 5), null);
  assert.equal(v("no_bets", 0), null);
  assert.equal(v("late_lock", 0), null); // nobody's money was in it
  assert.equal(alertFor(ev("round_result", { market: 1, round: 4, result: "up", players: 6 }), NAMES), null);
});

test("crash alerts; a start says how long the keeper was gone, quietly when it was just a deploy", () => {
  assert.ok(alertFor(ev("crash", { message: "boom" }), NAMES)!.loud);
  const back = alertFor(ev("start", { gapSeconds: 600, previousEvent: "crash", roundMode: "normal" }), NAMES)!;
  assert.ok(back.loud);
  assert.match(back.text, /10 min/);
  const deploy = alertFor(ev("start", { gapSeconds: 8, previousEvent: "stop", roundMode: "normal" }), NAMES)!;
  assert.equal(deploy.loud, false);
  assert.equal(alertFor(ev("stop", { signal: "SIGTERM" }), NAMES), null);
  assert.equal(alertFor(ev("action", { kind: "lock", outcome: "done" }), NAMES), null);
  assert.equal(alertFor(ev("rpc_error", { kind: "429" }), NAMES), null);
});

test("site down and back up both alert", () => {
  assert.ok(alertFor(ev("site", { name: "web", state: "down", downSeconds: 75 }), NAMES)!.loud);
  assert.equal(alertFor(ev("site", { name: "web", state: "up", downSeconds: 300 }), NAMES)!.loud, false);
});

test("throttle: the same alert waits 30 minutes, and no more than 20 an hour overall", () => {
  const t = new Throttle(1800, 20);
  assert.ok(t.allow("a", 0));
  assert.ok(!t.allow("a", 100));
  assert.ok(t.allow("a", 1801));
  const u = new Throttle(1800, 20);
  let sent = 0;
  for (let i = 0; i < 100; i++) if (u.allow(`k${i}`, i)) sent++;
  assert.equal(sent, 20);
  assert.equal(u.takeHeld(), 80);
  assert.equal(u.takeHeld(), 0);
  assert.ok(u.allow("fresh", 3601)); // the hour rolled over
});

test("the notifier tells you how many alerts the rate limit held back", async () => {
  const out: string[] = [];
  let now = 0;
  const n = new Notifier(async (text) => { out.push(text); return true; }, new Throttle(1800, 2), () => now);
  for (let i = 0; i < 5; i++) n.notify({ key: `k${i}`, text: `alert ${i}`, loud: true });
  await n.flush();
  assert.equal(out.length, 2);
  now = 3700;
  n.notify({ key: "later", text: "later", loud: true });
  await n.flush();
  assert.match(out[2], /3 more held back/);
});

test("site watch: down only after 60 s of failed checks, one alert per outage, then one back-up message", () => {
  const w = new SiteWatch(60);
  assert.equal(w.observe(true, 0), null);
  assert.equal(w.observe(false, 30), null);
  assert.equal(w.observe(false, 60), null); // 30 s down so far
  const d = w.observe(false, 95)!;
  assert.equal(d.state, "down");
  assert.equal(w.observe(false, 125), null); // still down: no repeat
  const u = w.observe(true, 200)!;
  assert.equal(u.state, "up");
  assert.equal(u.downSeconds, 170);
  // a single blip never alerts
  assert.equal(w.observe(false, 230), null);
  assert.equal(w.observe(true, 240), null);
});

test("the bot token never appears in logs, even inside an error message", async () => {
  const token = "123456789:AAH-fake_token_value_for_tests_only_xx";
  assert.equal(redact(`GET https://api.telegram.org/bot${token}/sendMessage failed`, token), "GET https://api.telegram.org/bot<token>/sendMessage failed");
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.join(" ")); };
  try {
    const send = telegramSender(token, "42", async () => { throw new Error(`fetch failed for https://api.telegram.org/bot${token}/sendMessage`); });
    assert.equal(await send("hi", true), false);
    const bad = telegramSender(token, "42", async () => new Response(JSON.stringify({ ok: false, description: "chat not found" }), { status: 400 }));
    assert.equal(await bad("hi", true), false);
  } finally {
    console.error = orig;
  }
  assert.ok(logged.length >= 2);
  for (const l of logged) assert.ok(!l.includes(token), "token leaked into the log");
});

test("the sender posts chat, text and the silent flag", async () => {
  let body: any, url = "";
  const send = telegramSender("1:abc", "42", async (u: any, init: any) => { url = String(u); body = JSON.parse(init.body); return new Response('{"ok":true}'); });
  assert.equal(await send("hello", false), true);
  assert.match(url, /sendMessage$/);
  assert.deepEqual(body, { chat_id: "42", text: "hello", disable_notification: true, disable_web_page_preview: true });
});

test("alerts name the table (market + currency) when the event carries one", () => {
  const a = alertFor({ type: "anomaly", code: "stuck_open", market: 1, lane: 4, table: "BTC/SOL", slotId: 17, round: 3, detail: "x" }, ["SOL", "BTC", "WIF"], "TWO FACED devnet");
  assert.ok(a && a.text.includes("BTC/SOL slot 17 round 3"), a?.text);
  const b = alertFor({ type: "anomaly", code: "stuck_open", market: 1, slotId: 5, round: 3, detail: "x" }, ["SOL", "BTC", "WIF"], "TWO FACED devnet");
  assert.ok(b && b.text.includes("BTC slot 5 round 3"), b?.text);
});
