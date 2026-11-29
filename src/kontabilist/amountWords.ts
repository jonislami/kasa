// An amount in euros written in Albanian words, as invoices carry it ("Shuma me fjalë"):
//   118.75 → "njëqind e tetëmbëdhjetë euro e shtatëdhjetë e pesë cent"
// Pure: scripts/invoice-selftest.ts checks it in Node.

const UNITS = ['', 'një', 'dy', 'tre', 'katër', 'pesë', 'gjashtë', 'shtatë', 'tetë', 'nëntë']
const TEENS = ['dhjetë', 'njëmbëdhjetë', 'dymbëdhjetë', 'trembëdhjetë', 'katërmbëdhjetë', 'pesëmbëdhjetë', 'gjashtëmbëdhjetë', 'shtatëmbëdhjetë', 'tetëmbëdhjetë', 'nëntëmbëdhjetë']
const TENS = ['', '', 'njëzet', 'tridhjetë', 'dyzet', 'pesëdhjetë', 'gjashtëdhjetë', 'shtatëdhjetë', 'tetëdhjetë', 'nëntëdhjetë']

/** 0 … 999 (0 → ''). */
function below1000(n: number): string {
  const h = Math.floor(n / 100)
  const r = n % 100
  const parts: string[] = []
  if (h) parts.push(`${UNITS[h]}qind`)
  if (r >= 20) parts.push(r % 10 ? `${TENS[Math.floor(r / 10)]} e ${UNITS[r % 10]}` : TENS[r / 10])
  else if (r >= 10) parts.push(TEENS[r - 10])
  else if (r) parts.push(UNITS[r])
  return parts.join(' e ')
}

/** A whole number in words: 0 → "zero", 1 200 → "një mijë e dyqind", 2 000 000 → "dy milionë". */
export function numberWords(n: number): string {
  n = Math.floor(Math.abs(n))
  if (n === 0) return 'zero'
  const millions = Math.floor(n / 1_000_000)
  const thousands = Math.floor((n % 1_000_000) / 1000)
  const rest = n % 1000
  const parts: string[] = []
  if (millions) parts.push(millions === 1 ? 'një milion' : `${numberWords(millions)} milionë`)
  if (thousands) parts.push(`${below1000(thousands)} mijë`)
  if (rest) parts.push(below1000(rest))
  return parts.join(' e ')
}

/** "njëqind e tetëmbëdhjetë euro e shtatëdhjetë e pesë cent"; no cents → "… euro". */
export function amountWords(v: number): string {
  const cents = Math.round(Math.abs(v) * 100)
  const euro = Math.floor(cents / 100)
  const c = cents % 100
  const text = `${numberWords(euro)} euro${c ? ` e ${numberWords(c)} cent` : ''}`
  return (v < 0 ? 'minus ' : '') + text
}
