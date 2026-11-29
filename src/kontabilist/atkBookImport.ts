// Reads an ATK sales / purchase book (the four official templates, as this program, EDI or other software fill them)
// back into documents: one invoice per row, with the amounts per rate and the flags the columns stand for.
// Pure (no database / browser imports): scripts/books-import-selftest.ts runs it in Node.
//
// The book is the inverse of atkBooks.buildRows: a document read here and written again gives the same row.
// Rows the book cannot turn into a document on its own are listed, not guessed:
// - credit / debit notes ([16] [18] [53] [55], negative totals): a note must point to its original invoice;
// - bad debts and adjustments ([20] [24] [22] [26] [57] [61] [59] [63]): entered by hand;
// - purchases under reverse charge in the sales book ([28]): they come from the purchase book ([65]).
import type { BookKind } from './atkBooks'
import { BOOK_LABELS } from './atkBooks'

export interface BookImportDoc {
  /** Row of the Excel sheet (1-based), for messages. */
  line: number
  kind: 'sale' | 'purchase'
  doc_type: 'invoice'
  category: string
  doc_date: string
  doc_no: string
  partner_name: string
  partner_nui: string
  partner_vat: string
  export: boolean
  vat_deductible: boolean
  vat_flag: 'none' | 'service_abroad' | 'reverse_charge' | 'import' | 'farmer'
  net_e: number
  vat_e: number
  net_d: number
  vat_d: number
  amt_c: number
  amt_a: number
}

export interface BookImportResult {
  book: BookKind
  docs: BookImportDoc[]
  /** Rows that are not imported, with the reason. */
  skipped: string[]
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const text = (v: unknown) => (v instanceof Date ? '' : String(v ?? '').trim())
const flat = (v: unknown) =>
  text(v)
    .toLowerCase()
    .replace(/\s+/g, '')

/** Which of the four books the sheet is, from its header rows (box numbers and column titles). */
export function detectBook(data: unknown[][]): BookKind | null {
  const head = data.slice(0, 8).map((r) => r.map(flat))
  const has = (s: string) => head.some((r) => r.includes(s))
  const any = (s: string) => head.some((r) => r.some((c) => c.includes(s)))
  if (has('[9]') && has('[12]')) return 'sales_vat'
  if (has('[31]') && has('[43]')) return 'purchase_vat'
  if (any('g=a+b+c+d+e+f')) return 'purchase_novat'
  if (any('d=a+b+c')) return 'sales_novat'
  return null
}

function toDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  // an Excel serial date (days since 1899-12-30) that came through as a number
  if (typeof v === 'number' && v > 30000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000)
    return d.toISOString().slice(0, 10)
  }
  const s = text(v)
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  return null
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const s = text(v).replace(/[\s €]/g, '')
  if (!s) return 0
  const t = s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : 0
}

/** The NUI / NF column: a number, or an ATK code (1 citizen, 2 service abroad, 3 export, 6 reverse charge). */
function partnerCode(v: unknown): { nui: string; code: '' | '2' | '3' | '6' } {
  const s = text(v).replace(/\s/g, '').replace(/\.0+$/, '')
  if (s === '2' || s === '3' || s === '6') return { nui: '', code: s }
  return { nui: s, code: '' }
}

const nz = (...v: number[]) => v.some((x) => Math.abs(x) >= 0.005)

export function parseBook(data: unknown[][]): BookImportResult | null {
  const book = detectBook(data)
  if (!book) return null
  const vat = book === 'sales_vat' || book === 'purchase_vat'
  const marker = book === 'sales_vat' ? '[9]' : book === 'purchase_vat' ? '[31]' : book === 'sales_novat' ? 'd=a+b+c' : 'g=a+b+c+d+e+f'
  const start = data.findIndex((r) => r.some((c) => flat(c).startsWith(marker))) + 1
  const from = vat ? 6 : 5
  const width = { sales_vat: 18, purchase_vat: 23, sales_novat: 4, purchase_novat: 7 }[book]
  const docs: BookImportDoc[] = []
  const skipped: string[] = []

  data.slice(start).forEach((r, i) => {
    const line = start + i + 1
    const date = toDate(r[1])
    const name = text(r[3])
    if (!date) {
      // the totals row and empty rows have no date; a row with a name but no date is a mistake
      if (name) skipped.push(`Rreshti ${line}: data mungon ose nuk njihet`)
      return
    }
    const z = Array.from({ length: width }, (_, k) => r2(toNum(r[from + k])))
    const { nui, code } = partnerCode(r[4])
    const doc_no = text(r[2]).replace(/\.0+$/, '')
    const who = `Rreshti ${line} (${doc_no || 'pa numër'}, ${name || 'pa emër'})`
    const d: BookImportDoc = {
      line,
      kind: book.startsWith('sales') ? 'sale' : 'purchase',
      doc_type: 'invoice',
      category: 'goods',
      doc_date: date,
      doc_no,
      partner_name: name,
      partner_nui: nui,
      partner_vat: vat ? text(r[5]).replace(/\.0+$/, '') : '',
      export: code === '3',
      vat_deductible: true,
      vat_flag: code === '2' ? 'service_abroad' : code === '6' ? 'reverse_charge' : 'none',
      net_e: 0,
      vat_e: 0,
      net_d: 0,
      vat_d: 0,
      amt_c: 0,
      amt_a: 0,
    }

    if (book === 'sales_vat') {
      if (nz(z[7], z[13])) return skipped.push(`${who}: notë debitore / kreditore ([16] [18]) – regjistroje me dorë te fatura origjinale`)
      if (nz(z[8], z[9], z[14], z[15])) return skipped.push(`${who}: borxh i keq ose rregullim ([20] [24] [22] [26]) – regjistroje me dorë`)
      if (nz(z[10])) return skipped.push(`${who}: blerje me ngarkesë të kundërt ([28]) – merret nga libri i blerjes ([65])`)
      d.amt_a = z[0]
      d.amt_c = r2(z[1] + z[2] + z[3])
      if (nz(z[1])) d.vat_flag = 'service_abroad'
      else if (nz(z[2])) d.vat_flag = 'reverse_charge'
      if (nz(z[5])) {
        d.export = true
        d.amt_c = r2(d.amt_c + z[5])
      }
      d.net_e = z[6]
      d.net_d = z[12]
    } else if (book === 'purchase_vat') {
      if (nz(z[8], z[18])) return skipped.push(`${who}: notë debitore / kreditore ([53] [55]) – regjistroje me dorë te fatura origjinale`)
      if (nz(z[9], z[10], z[19], z[20])) return skipped.push(`${who}: borxh i keq ose rregullim ([57] [61] [59] [63]) – regjistroje me dorë`)
      const asset = nz(z[1], z[3], z[5], z[7], z[14], z[16])
      d.category = asset ? 'assets' : 'goods'
      if (nz(z[11])) {
        // reverse charge: the supplier's amount without VAT; the book computes the VAT ([65] × 18%)
        d.vat_flag = 'reverse_charge'
        d.category = 'services'
        d.amt_c = z[11]
      } else {
        d.amt_a = r2(z[0] + z[1])
        if (nz(z[2], z[3])) {
          d.vat_deductible = false
          d.net_e = r2(z[2] + z[3])
        } else if (nz(z[4], z[5], z[13], z[14])) {
          d.vat_flag = 'import'
          d.net_e = r2(z[4] + z[5])
          d.net_d = r2(z[13] + z[14])
        } else {
          if (nz(z[17])) d.vat_flag = 'farmer'
          d.net_e = r2(z[6] + z[7])
          d.net_d = r2(z[15] + z[16] + z[17])
        }
      }
    } else {
      const total = book === 'sales_novat' ? z[3] || r2(z[0] + z[1] + z[2]) : z[6] || r2(z[0] + z[1] + z[2] + z[3] + z[4] + z[5])
      if (total < 0) return skipped.push(`${who}: shumë negative (notë kreditore) – regjistroje me dorë te fatura origjinale`)
      d.amt_a = total
      if (book === 'sales_novat') {
        if (nz(z[1])) d.vat_flag = 'service_abroad'
        if (nz(z[2])) d.export = true
      } else if (nz(z[5])) {
        d.vat_flag = 'reverse_charge'
        d.category = 'services'
      } else if (nz(z[3], z[4])) {
        d.vat_flag = 'import'
        d.category = nz(z[4]) ? 'assets' : 'goods'
      } else d.category = nz(z[2]) ? 'assets' : nz(z[1]) ? 'services' : 'goods'
    }

    d.vat_e = r2(d.net_e * 0.18)
    d.vat_d = r2(d.net_d * 0.08)
    if (!nz(d.net_e, d.net_d, d.amt_c, d.amt_a)) return skipped.push(`${who}: pa shuma`)
    if (d.kind === 'purchase' && !d.doc_no) return skipped.push(`${who}: mungon numri i faturës së furnitorit`)
    docs.push(d)
  })
  return { book, docs, skipped }
}

export const bookLabel = (b: BookKind) => BOOK_LABELS[b]
