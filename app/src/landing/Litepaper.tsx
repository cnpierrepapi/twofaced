// twofaced.fun/litepaper: the game, the rules and how it's built (lib/litepaper.ts holds the text).
import { LITEPAPER } from '../lib/litepaper'

export function Litepaper({ appHref }: { appHref: string }) {
  return (
    <div className="rm">
      <header className="lp-top rm-top">
        <a className="lp-mark" href="/" aria-label="TWO FACED, back to the town"><span className="two">TWO</span><span className="faced">FACED</span></a>
        <nav>
          <a className="lp-link" href="/">The town</a>
          <a className="lp-launch" href={appHref}>Launch app</a>
        </nav>
      </header>
      <main className="rm-main lpp">
        <span className="lp-tag">{LITEPAPER.kicker}</span>
        <h1>{LITEPAPER.title}</h1>
        <div className="lpp-lede">{LITEPAPER.lede.map((p) => <p key={p}>{p}</p>)}</div>
        {LITEPAPER.sections.map((s) => (
          <section key={s.title} className="lpp-sec">
            <h2>{s.title}</h2>
            {s.body.map((p) => <p key={p}>{p}</p>)}
            {s.list && <ul>{s.list.map((li) => <li key={li}>{li}</li>)}</ul>}
            {s.link && <p><a className="lpp-link" href={s.link.href}>{s.link.label}</a></p>}
          </section>
        ))}
        <p className="lpp-end"><a className="lp-launch big" href={appHref}>Launch app</a></p>
      </main>
    </div>
  )
}
