// twofaced.fun/roadmap: what comes after launch (lib/roadmap.ts holds the items; his order 7 Dec).
import { ROADMAP } from '../lib/roadmap'

export function Roadmap({ appHref }: { appHref: string }) {
  return (
    <div className="rm">
      <header className="lp-top rm-top">
        <a className="lp-mark" href="/" aria-label="TWO FACED, back to the town"><span className="two">TWO</span><span className="faced">FACED</span></a>
        <nav>
          <a className="lp-link" href="/">The town</a>
          <a className="lp-launch" href={appHref}>Launch app</a>
        </nav>
      </header>
      <main className="rm-main">
        <span className="lp-tag">Roadmap</span>
        <h1>What's next</h1>
        <p className="rm-lede">Same game underneath all of it: say one thing, bet another, get read.</p>
        <ol className="rm-list">
          {ROADMAP.map((i) => (
            <li key={i.title} className={`rm-item ${i.when}`}>
              <span className="rm-when mono">{i.when === 'next' ? 'Next' : 'Later'}</span>
              <h2>{i.title}</h2>
              <p>{i.body}</p>
            </li>
          ))}
        </ol>
      </main>
    </div>
  )
}
