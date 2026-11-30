// The banks licensed in Kosovo, in the order of the Central Bank's register (BQK, "Lista e institucioneve financiare",
// 19.11.2026: the ten banks, before the microfinance institutions), and the check of a Kosovo IBAN.
// Pure: scripts/invoice-selftest.ts checks the IBAN rules in Node.

export const KOSOVO_BANKS = [
  'NLB Banka',
  'Banka për Biznes (BPB)',
  'Banka Ekonomike',
  'Raiffeisen Bank Kosovo',
  'ProCredit Bank',
  'TEB',
  'BKT Kosova',
  'Ziraat Bank',
  'Banka Credins',
  'Pribank',
] as const

/** "XK05 1212 0123 4567 8906": groups of four, as on paper. */
export const formatIban = (iban: string) => iban.replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim()

/**
 * Checks an IBAN: the length of its country (Kosovo XK: 20 characters, 18 digits after XK) and the ISO 13616
 * check digits (mod 97 = 1). Returns null when it is fine, else what is wrong.
 */
export function ibanProblem(raw: string): string | null {
  const iban = raw.replace(/\s+/g, '').toUpperCase()
  if (!iban) return null
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return 'IBAN-i fillon me kodin e shtetit (p.sh. XK) dhe dy shifra kontrolli'
  if (iban.startsWith('XK') && !/^XK\d{18}$/.test(iban)) return 'IBAN-i i Kosovës ka 20 shenja: XK dhe 18 shifra'
  if (iban.length < 15 || iban.length > 34) return 'Gjatësia e IBAN-it nuk është e saktë'
  const moved = iban.slice(4) + iban.slice(0, 4)
  const digits = moved.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55))
  let rest = 0
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97
  return rest === 1 ? null : 'Shifrat e kontrollit të IBAN-it nuk përputhen – kontrollo numrin'
}
