// The "other amount" box next to the quick-pick buttons. Pure, so it is tested (amountbox.test.ts).
// 12 Dec: the box used to go blank whenever what you had typed so far equalled a quick pick, so 0.015 passed 0.01, went
// blank and ended up as 5. Now it only goes blank when you TAP a quick pick. Whatever you type stays.
export interface AmountBox { text: string; amount: number | null; picked: boolean }

export const EMPTY_BOX: AmountBox = { text: '', amount: null, picked: false }
/** Phones set to German, French, Italian and so on type a comma for the decimal point. */
export const dots = (v: string) => v.replace(/,/g, '.')
export const typed = (v: string): AmountBox => { const text = dots(v); return { text, amount: text.trim() === '' ? null : Number(text), picked: false } }
export const tapped = (chip: number): AmountBox => ({ text: String(chip), amount: chip, picked: true })
/** What the box itself shows: a tapped quick pick lights its own button, so the box stays free. */
export const shown = (b: AmountBox) => (b.picked ? '' : b.text)
