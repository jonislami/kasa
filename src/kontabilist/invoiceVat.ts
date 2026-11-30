// The format of a sales invoice by the VAT status of the company (Ligji nr. 05/L-037 për TVSH, as published in English
// by the Assembly: neni 45 – invoice to a taxable person, neni 46 – to other persons; exemptions nenet 27, 28, 31–33;
// reverse charge neni 52, paragrafi 1). Pure: scripts/invoice-selftest.ts checks it in Node.

export const VAT_LAW = 'Ligji nr. 05/L-037 për TVSH-në'

/** Provisions of the law an exempt supply can rest on (neni 45, 1.11 and neni 46, paragrafi 3: the invoice names it). */
export const EXEMPT_ARTICLES = [
  { value: 'art27', article: 27, label: 'Neni 27 – veprimtari me interes publik (shëndetësi, arsim, kulturë, shërbime sociale)' },
  { value: 'art28', article: 28, label: 'Neni 28 – veprimtari të tjera (sigurime, kredi, shërbime financiare, prona)' },
  { value: 'art31', article: 31, label: 'Neni 31 – eksporti' },
  { value: 'art32', article: 32, label: 'Neni 32 – transporti ndërkombëtar' },
  { value: 'art33', article: 33, label: 'Neni 33 – furnizime të trajtuara si eksport' },
] as const
export type ExemptArticle = (typeof EXEMPT_ARTICLES)[number]['value']

/** "art27|1.8" → its parts. */
export function parseLegalRef(ref: string | null | undefined): { article: ExemptArticle | ''; paragraph: string } {
  const [a = '', p = ''] = (ref ?? '').split('|')
  return { article: EXEMPT_ARTICLES.some((x) => x.value === a) ? (a as ExemptArticle) : '', paragraph: p.trim() }
}
export const joinLegalRef = (article: string, paragraph: string) => (article ? [article, paragraph.trim()].filter(Boolean).join('|') : null)

/** "neni 27, paragrafi 1, nënparagrafi 1.8" from "art27|1.8". */
export function legalRefText(ref: string | null | undefined): string | null {
  const { article, paragraph } = parseLegalRef(ref)
  const a = EXEMPT_ARTICLES.find((x) => x.value === article)
  if (!a) return null
  const p = paragraph
  if (!p) return `neni ${a.article}`
  // "1.8" → paragraph 1, sub-paragraph 1.8; "2" → paragraph 2
  return /^\d+\.\d+/.test(p) ? `neni ${a.article}, paragrafi ${p.split('.')[0]}, nënparagrafi ${p}` : `neni ${a.article}, paragrafi ${p}`
}

export interface VatDocIn {
  kind: string
  doc_type?: string
  export?: boolean
  vat_flag?: string | null
  vat_e: number
  vat_d: number
  net_e: number
  net_d: number
  amt_c: number
  amt_a: number
  seller_vat?: boolean | null
  vat_legal_ref?: string | null
}

/**
 * Whether the invoice is drawn as a VAT invoice: the status kept on the document when it was issued (0061); before
 * that, the company's status now – and a document that carries VAT is always a VAT invoice.
 */
export function isVatInvoice(d: VatDocIn, companyVat: boolean): boolean {
  if (d.vat_e || d.vat_d) return true
  return d.seller_vat ?? companyVat
}

/** Title of the sales document. */
export function invoiceTitle(d: VatDocIn, vat: boolean): string {
  if (d.kind === 'proforma') return vat ? 'Faturë proformë' : 'Proformë pa TVSH'
  if (d.doc_type === 'credit_note') return 'Faturë kreditore'
  if (d.doc_type === 'debit_note') return 'Faturë debitore'
  return vat ? 'Faturë tatimore' : 'Faturë shitjeje pa TVSH'
}

/** The notes the law asks for on a VAT invoice: the provision of an exemption, the reverse charge. */
export function vatNotes(d: VatDocIn): string[] {
  const out: string[] = []
  if (d.vat_flag === 'reverse_charge')
    out.push(`Ngarkesë e kundërt: TVSH-në e llogarit dhe e paguan blerësi (${VAT_LAW}, neni 52, paragrafi 1).`)
  const ref = legalRefText(d.vat_legal_ref)
  const exempt = d.amt_a > 0 || d.amt_c > 0 || d.export
  if (exempt && d.vat_flag !== 'reverse_charge') {
    const fallback = d.export || d.vat_flag === 'service_abroad' ? 'neni 31' : null
    const r = ref ?? fallback
    out.push(r ? `Furnizim i liruar nga TVSH-ja sipas Ligjit nr. 05/L-037 për TVSH-në, ${r}.` : 'Furnizim i liruar nga TVSH-ja – shëno nenin e ligjit që e liron.')
  }
  return out
}

/** What is missing on a VAT invoice that the law asks for (shown before saving). */
export function vatInvoiceProblems(d: VatDocIn): string[] {
  const out: string[] = []
  const exempt = d.amt_a > 0 || (d.amt_c > 0 && !d.export)
  if (exempt && d.vat_flag !== 'reverse_charge' && !legalRefText(d.vat_legal_ref)) out.push('Fatura ka furnizim të liruar: zgjidh nenin e ligjit që e liron (del në faturë).')
  return out
}

export const NON_VAT_NOTE = 'Shitësi nuk është i regjistruar për TVSH.'
export const VAT_RATE_PCT: Record<string, number> = { E: 18, D: 8, C: 0, A: 0 }
