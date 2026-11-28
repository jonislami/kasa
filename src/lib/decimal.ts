/**
 * Decimal numbers typed the Albanian way: "12,50" (comma) – and also "12.50", "1.234,50", "1 234,50", "−2".
 * The text is kept as typed in the field; the number is parsed from it and shown again with a comma.
 */

/** Parses a typed decimal. With both "," and "." the last one is the decimal separator; one kind repeated = thousands. */
export function parseDecimal(s: string | number | null | undefined): number {
  if (typeof s === 'number') return Number.isFinite(s) ? s : 0
  if (!s) return 0
  let t = String(s).trim().replace(/[\s €%]/g, '').replace(/[−–]/g, '-')
  const neg = t.startsWith('-')
  t = t.replace(/[^\d.,]/g, '')
  const commas = (t.match(/,/g) ?? []).length
  const dots = (t.match(/\./g) ?? []).length
  let int = t
  let frac = ''
  if (commas && dots) {
    const i = Math.max(t.lastIndexOf(','), t.lastIndexOf('.'))
    int = t.slice(0, i)
    frac = t.slice(i + 1)
  } else if (commas === 1 || dots === 1) {
    const i = commas ? t.indexOf(',') : t.indexOf('.')
    int = t.slice(0, i)
    frac = t.slice(i + 1)
  }
  const v = Number(`${int.replace(/\D/g, '') || '0'}.${frac.replace(/\D/g, '') || '0'}`)
  if (!Number.isFinite(v)) return 0
  return neg ? -v : v
}

/** True when the text holds no number at all (empty, "-", ","). */
export const isBlankDecimal = (s: string) => !/\d/.test(s)

/** Shows a number with a decimal comma, at least `minDecimals` decimals ("12,50"); 0 / null → "" when blankZero. */
export function formatDecimal(n: number | null | undefined, minDecimals = 0, blankZero = true): string {
  if (n == null || !Number.isFinite(n) || (blankZero && n === 0)) return ''
  const [i, f = ''] = String(Number(n.toFixed(6))).split('.')
  const frac = f.padEnd(minDecimals, '0')
  return frac ? `${i},${frac}` : i
}

/** Keeps only what a decimal field accepts while typing: digits, "," "." and a leading minus. */
export function cleanDecimalText(s: string, allowNegative = true): string {
  const t = s.replace(/[−–]/g, '-').replace(/[^\d.,-]/g, '')
  const neg = allowNegative && t.trimStart().startsWith('-')
  return (neg ? '-' : '') + t.replace(/-/g, '')
}
