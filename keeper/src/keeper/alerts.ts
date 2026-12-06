// Telegram alerts: the keeper's event log decides what is worth a message, a throttle keeps a bad hour from
// flooding the phone, and SiteWatch turns a stream of health checks into one "down" and one "back up".
// No imports on purpose: app/server/alerts.ts is a copy of this file (the web watches the keeper with it).
// Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID. Without both, nothing is sent. The token is never logged.

export interface Alert { key: string; text: string; loud: boolean }
type Ev = { type: string; [k: string]: any };

const where = (e: Ev, names: string[]) =>
  [e.table ? String(e.table) : e.market !== undefined && e.market !== null ? names[e.market] ?? `market ${e.market}` : "", e.slotId !== undefined ? `slot ${e.slotId}` : "", e.round !== undefined ? `round ${e.round}` : ""]
    .filter(Boolean).join(" ");

const mins = (s: number) => (s >= 120 ? `${Math.round(s / 60)} min` : `${Math.round(s)} s`);

/** Is this event worth a Telegram message? null = no. */
export function alertFor(e: Ev, names: string[], prefix = "TWO FACED"): Alert | null {
  switch (e.type) {
    case "anomaly":
      return { key: `anomaly:${e.code}:${e.market ?? ""}`, loud: true, text: `${prefix}: ${e.code} ${where(e, names)}\n${e.detail ?? ""}`.trim() };
    case "round_result":
      // one-sided and flat rounds refund everyone by design; only a late keeper with money in the round is trouble
      if (e.result === "void" && (e.players ?? 0) > 0 && (e.voidReason === "late_lock" || e.voidReason === "late_settle" || e.voidReason === "bad_data"))
        return { key: `void:${e.market}`, loud: true, text: `${prefix}: round voided (${e.voidReason}) with ${e.players} player(s), ${where(e, names)}` };
      return null;
    case "crash":
      return { key: `crash:${e.name ?? "keeper"}`, loud: true, text: `${prefix}: ${e.name ?? "keeper"} crashed\n${String(e.message ?? "").slice(0, 300)}` };
    case "start": {
      const gap = Number(e.gapSeconds ?? 0);
      if (gap > 60) return { key: "start", loud: true, text: `${prefix}: keeper back up after ${mins(gap)} down (last thing before: ${e.previousEvent ?? "nothing"})` };
      return { key: "start", loud: false, text: `${prefix}: keeper restarted (${e.roundMode ?? "?"} rounds, ${mins(gap)} gap)` };
    }
    case "site":
      if (e.state === "down") return { key: `site:${e.name}`, loud: true, text: `${prefix}: ${e.name} has been down for ${mins(e.downSeconds)}${e.detail ? `\n${e.detail}` : ""}` };
      return { key: `site-up:${e.name}`, loud: false, text: `${prefix}: ${e.name} is back up after ${mins(e.downSeconds)}` };
    default:
      return null;
  }
}

/** Per-alert cooldown plus a cap per rolling hour. Held-back alerts are counted so the next message can say so. */
export class Throttle {
  private last = new Map<string, number>();
  private sent: number[] = [];
  private held = 0;
  constructor(private cooldown = 1800, private perHour = 20) {}
  allow(key: string, now: number): boolean {
    this.sent = this.sent.filter((t) => now - t < 3600);
    const l = this.last.get(key);
    if ((l !== undefined && now - l < this.cooldown) || this.sent.length >= this.perHour) { this.held++; return false; }
    this.last.set(key, now);
    this.sent.push(now);
    if (this.last.size > 1000) this.last.clear();
    return true;
  }
  takeHeld() { const h = this.held; this.held = 0; return h; }
}

export type Sender = (text: string, loud: boolean) => Promise<boolean>;

/** Sends alerts one at a time in order; never throws. */
export class Notifier {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private send: Sender, private throttle = new Throttle(), private now = () => Math.floor(Date.now() / 1000)) {}
  notify(a: Alert) {
    if (!this.throttle.allow(a.key, this.now())) return;
    const held = this.throttle.takeHeld();
    const text = held ? `${a.text}\n(${held} more held back by the rate limit, see the keeper log)` : a.text;
    this.chain = this.chain.then(() => this.send(text, a.loud)).catch(() => {});
  }
  /** Wait for queued messages, at most `ms` (used before exiting on a crash). */
  flush(ms = 4000) { return Promise.race([this.chain, new Promise((r) => setTimeout(r, ms).unref?.())]); }
}

export const redact = (s: string, token: string) => (token ? s.split(token).join("<token>") : s);

export function telegramSender(token: string, chatId: string, fetchFn: typeof fetch = fetch): Sender {
  return async (text, loud) => {
    try {
      const r = await fetchFn(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3500), disable_notification: !loud, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) return true;
      console.error(redact(`telegram alert refused: ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`, token));
    } catch (e: any) {
      console.error(redact(`telegram alert failed: ${e?.message ?? e}`, token));
    }
    return false;
  };
}

/** From env, or null when alerts are off. */
export function notifierFromEnv(env = process.env): Notifier | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim(), chat = env.TELEGRAM_CHAT_ID?.trim();
  return token && chat ? new Notifier(telegramSender(token, chat)) : null;
}

/** Health checks in, at most one "down" (after `downAfter` seconds of failures) and one "up" per outage out. */
export class SiteWatch {
  private failingSince: number | null = null;
  private reported = false;
  constructor(private downAfter = 60) {}
  observe(ok: boolean, now: number): { state: "down" | "up"; downSeconds: number } | null {
    if (ok) {
      const since = this.failingSince, was = this.reported;
      this.failingSince = null;
      this.reported = false;
      return was && since !== null ? { state: "up", downSeconds: now - since } : null;
    }
    if (this.failingSince === null) this.failingSince = now;
    const down = now - this.failingSince;
    if (!this.reported && down >= this.downAfter) { this.reported = true; return { state: "down", downSeconds: down }; }
    return null;
  }
}

/** Polls `url` every `everyMs`; on a down/up change calls `report`. Returns a stop function. */
export function watchSite(url: string, report: (r: { state: "down" | "up"; downSeconds: number; detail?: string }) => void, everyMs = 20_000, downAfter = 60, fetchFn: typeof fetch = fetch) {
  const w = new SiteWatch(downAfter);
  let lastErr = "";
  const tick = async () => {
    let ok = false;
    try {
      const r = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
      ok = r.ok;
      if (!ok) lastErr = `HTTP ${r.status}`;
    } catch (e: any) {
      lastErr = String(e?.cause?.code ?? e?.message ?? e).slice(0, 120);
    }
    const change = w.observe(ok, Math.floor(Date.now() / 1000));
    if (change) report({ ...change, detail: change.state === "down" ? `${url}: ${lastErr}` : undefined });
  };
  const id = setInterval(() => void tick(), everyMs);
  id.unref?.();
  return () => clearInterval(id);
}
