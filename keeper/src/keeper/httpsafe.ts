// Small guards so a hostile or broken request can never take the server down (5 Dec: a scanner's
// "//%2e%2e%2f%2eenv" made `new URL()` throw inside the handler and the whole process exited).
import type http from 'node:http'

/** The request's URL, or null when it can't be parsed. Never throws. */
export function safeUrl(raw: string | undefined): URL | null {
  try {
    const u = new URL(raw || '/', 'http://x')
    return u.host === 'x' ? u : null // "//evil.com" parses with another host: refuse it
  } catch {
    return null
  }
}

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>

/** Wrap a request handler: a bad URL gets 400, any error inside gets 500, the process carries on. */
export function guard(handler: Handler): Handler {
  return async (req, res) => {
    const fail = (code: number, msg: string) => {
      if (!res.headersSent) res.writeHead(code, { 'content-type': 'text/plain' })
      res.end(msg)
    }
    try {
      if (!safeUrl(req.url)) return fail(400, 'bad request')
      await handler(req, res)
    } catch (e: any) {
      console.error(`request failed (${String(req.url).slice(0, 80)}): ${`${e?.message ?? e}`.slice(0, 160)}`)
      try { fail(500, 'server error') } catch { /* socket already gone */ }
    }
  }
}
