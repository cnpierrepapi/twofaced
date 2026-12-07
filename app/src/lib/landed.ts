// The "it's in" dialog after a bet or a call-out lands (his pick 7 Dec night: tell after it lands, with confetti).
// Copy written with /human-voice: short, plain, no em dashes. Tests in landed.test.ts.

export interface Landed { title: string; body: string[] }

export function betLanded(o: { call: string; real: string; amountText: string; currency: string }): Landed {
  const money = `${o.amountText} ${o.currency}`
  if (o.call === o.real) {
    return {
      title: 'Your bet is in',
      body: [
        `You told the table ${o.call}, and your money's on ${o.real} too: ${money}, sealed until the reveal.`,
        'Playing it straight. Now read the others.',
      ],
    }
  }
  return {
    title: 'Your bet is in',
    body: [
      `You told the table ${o.call}. Your money's on ${o.real}: ${money}, sealed until the reveal.`,
      "Nice bluff. Only you can see the real side. Now read the others.",
    ],
  }
}

export function calloutLanded(o: { target: string; saysLie: boolean }): Landed {
  return {
    title: `You called ${o.target} ${o.saysLie ? 'a LIAR' : 'HONEST'}`,
    body: [
      'Read them right and you take a cut of their winnings. Read them wrong and they take a cut of yours.',
      'You find out at the reveal.',
    ],
  }
}

/** Confetti is skipped for anyone whose system asks for reduced motion. */
export const wantsConfetti = (prefersReducedMotion: boolean) => !prefersReducedMotion
