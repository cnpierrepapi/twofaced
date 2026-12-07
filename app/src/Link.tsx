// Client-side page changes without reloading the live feed. Real hrefs, so links open in new tabs and can be shared.
import { useEffect, useState, type ReactNode } from 'react'
import { hrefFor, parseRoute, type Route } from './lib/route'

/** On the main domain and in local dev the app lives under /app; on app.twofaced.fun it is the root. */
const base = () => (typeof window !== 'undefined' && /^\/app(\.html)?(\/|$)/.test(window.location.pathname) ? '/app' : '')
export const fullHref = (r: Route) => { const h = hrefFor(r); return base() + (h === '/' && base() ? '' : h) }

export function navigate(r: Route) {
  window.history.pushState(null, '', fullHref(r))
  window.dispatchEvent(new Event('tf-navigate'))
  window.scrollTo(0, 0)
}

export function useRoute(): Route {
  const [path, setPath] = useState(() => window.location.pathname)
  useEffect(() => {
    const on = () => setPath(window.location.pathname)
    window.addEventListener('popstate', on)
    window.addEventListener('tf-navigate', on)
    return () => { window.removeEventListener('popstate', on); window.removeEventListener('tf-navigate', on) }
  }, [])
  return parseRoute(path)
}

/** `onGo` runs after a plain click navigates (e.g. close the menu the link sits in). */
export function Link({ to, children, className, title, onGo }: { to: Route; children: ReactNode; className?: string; title?: string; onGo?: () => void }) {
  return (
    <a
      href={fullHref(to)}
      className={className}
      title={title}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        navigate(to)
        onGo?.()
      }}
    >
      {children}
    </a>
  )
}
