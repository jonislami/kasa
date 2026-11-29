// Round trip of the ATK books: documents → the original ATK .xlsx file (fillTemplate) → read back (parseBook)
// → the book again. Every importable row must come back with the same amounts, date, number, name and NUI;
// notes and adjustments must be listed as skipped, not imported.
//   npx tsx --tsconfig tsconfig.app.json scripts/books-import-selftest.ts
import { readFileSync } from 'node:fs'
import { readSheet } from 'read-excel-file/node'
import { buildRows, TEMPLATES, type BookDoc, type BookKind } from '../src/kontabilist/atkBooks'
import { fillTemplate } from '../src/kontabilist/atkXlsx'
import { detectBook, parseBook, type BookImportDoc } from '../src/kontabilist/atkBookImport'

let failed = 0
const ok = (name: string, cond: boolean, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : ' ' + extra}`)
  if (!cond) failed++
}

const base = { vat_no: '', vat_nd: 0, asset: false, export: false, category: 'goods', vat_flag: 'none', doc_type: 'invoice', net_e: 0, vat_e: 0, net_d: 0, vat_d: 0, amt_c: 0, amt_a: 0 } as const
const docs: BookDoc[] = [
  // sales
  { ...base, kind: 'sale', date: '2026-10-03', doc_no: 'S-1', partner: 'Kompania A', nui: '810243569', vat_no: '330111111', net_e: 1000, vat_e: 180, total: 1180 },
  { ...base, kind: 'sale', date: '2026-10-04', doc_no: 'S-2', partner: 'Kompania B', nui: '811111111', net_e: 12.5, vat_e: 2.25, net_d: 18.75, vat_d: 1.5, amt_a: 3, total: 38 },
  { ...base, kind: 'sale', date: '2026-10-05', doc_no: 'S-3', partner: 'Klient jashtë', nui: '', export: true, amt_c: 500, total: 500 },
  { ...base, kind: 'sale', date: '2026-10-06', doc_no: 'S-4', partner: 'Firma DE', nui: '', vat_flag: 'service_abroad', amt_c: 250, total: 250 },
  { ...base, kind: 'sale', date: '2026-10-07', doc_no: 'S-5', partner: 'Qytetar', nui: '1', net_d: 7.44, vat_d: 0.6, total: 8.04 },
  { ...base, kind: 'sale', date: '2026-10-08', doc_no: 'KR-1', partner: 'Kompania B', nui: '811111111', doc_type: 'credit_note', net_e: -100, vat_e: -18, total: -118 },
  // purchases
  { ...base, kind: 'purchase', date: '2026-10-07', doc_no: 'B-1', partner: 'Furnitori', nui: '812395037', vat_no: '330000000', net_e: 2000, vat_e: 360, net_d: 100, vat_d: 8, total: 2468 },
  { ...base, kind: 'purchase', date: '2026-10-08', doc_no: 'B-2', partner: 'Pajisje SH.P.K.', nui: '812000000', category: 'assets', asset: true, net_e: 5000, vat_e: 900, total: 5900 },
  { ...base, kind: 'purchase', date: '2026-10-09', doc_no: 'B-3', partner: 'Dogana', nui: '812000001', vat_flag: 'import', net_e: 800, vat_e: 144, total: 944 },
  { ...base, kind: 'purchase', date: '2026-10-10', doc_no: 'R-1', partner: 'Google Ireland', nui: '', vat_flag: 'reverse_charge', category: 'services', amt_c: 300, total: 300 },
  { ...base, kind: 'purchase', date: '2026-10-11', doc_no: 'B-4', partner: 'Restoranti', nui: '812000002', vat_nd: 9, net_e: 50, vat_e: 9, total: 59 },
  { ...base, kind: 'purchase', date: '2026-10-12', doc_no: 'B-5', partner: 'Fermeri', nui: '1234567890', vat_flag: 'farmer', net_d: 200, vat_d: 16, total: 216 },
  { ...base, kind: 'purchase', date: '2026-10-13', doc_no: 'B-6', partner: 'Libraria', nui: '812000003', amt_a: 40, total: 40 },
]

/** The imported document as the book reads it (the same shape buildRows takes). */
const asBookDoc = (d: BookImportDoc): BookDoc => ({
  kind: d.kind,
  date: d.doc_date,
  doc_no: d.doc_no,
  partner: d.partner_name,
  nui: d.partner_nui,
  vat_no: d.partner_vat,
  doc_type: d.doc_type,
  vat_flag: d.vat_flag,
  category: d.category,
  asset: d.category === 'assets',
  export: d.export,
  net_e: d.net_e,
  vat_e: d.vat_e,
  net_d: d.net_d,
  vat_d: d.vat_d,
  amt_c: d.amt_c,
  amt_a: d.amt_a,
  vat_nd: d.vat_deductible ? 0 : d.vat_e + d.vat_d,
  total: d.net_e + d.vat_e + d.net_d + d.vat_d + d.amt_c + d.amt_a,
})

for (const b of ['sales_vat', 'purchase_vat', 'sales_novat', 'purchase_novat'] as BookKind[]) {
  const rows = buildRows(b, docs)
  const file = fillTemplate(new Uint8Array(readFileSync(`public/atk/${b}.xlsx`)), b, rows, TEMPLATES[b].widths.length)
  const data = (await readSheet(Buffer.from(file))) as unknown[][]
  ok(`${b}: libri njihet`, detectBook(data) === b, String(detectBook(data)))
  const res = parseBook(data)!
  // notes (and the reverse-charge purchase in the sales book) are skipped; everything else comes back
  const notes = rows.filter((r) => r.doc.doc_type !== 'invoice' || (b === 'sales_vat' && r.doc.kind === 'purchase')).length
  ok(`${b}: ${rows.length - notes} dokumente lexohen, ${notes} lihen me arsye`, res.docs.length === rows.length - notes && res.skipped.length === notes, `${res.docs.length}/${res.skipped.length} ${res.skipped.join(' | ')}`)
  const again = buildRows(b, res.docs.map(asBookDoc))
  const want = rows.filter((r) => !(r.doc.doc_type !== 'invoice' || (b === 'sales_vat' && r.doc.kind === 'purchase')))
  want.forEach((w, i) => {
    const g = again[i]
    const same = g && JSON.stringify(g.text) === JSON.stringify(w.text) && JSON.stringify(g.amounts) === JSON.stringify(w.amounts)
    ok(`${b}: ${w.doc.doc_no} njësoj pas importit`, Boolean(same), `\n  pritej ${JSON.stringify([w.text, w.amounts])}\n  doli   ${JSON.stringify(g && [g.text, g.amounts])}`)
  })
}

// decimal comma inside the cells, as some programs write the book
const sheet: unknown[][] = [
  ['Nr.', 'Fatura', '', 'Blerësi'],
  ['', 'Data', 'Numri i faturës', 'Emri i blerësit', 'Numri Fiskal i blerësit', 'Numri i TVSH-së së blerësit'],
  ['Numri i kutisë në Deklaratën e TVSH-së', '', '', '', '', '', '[9]', '[10a]', '[10b]', '[10c]', '[10] = [10a]+[10b]+[10c]', '[11]', '[12]', '[16]', '[20]', '[24]', '[28]', '[K1]', '[14]'],
  [1, '05.10.2026', 'F-9', 'Blerësi', '810000009', '', '', '', '', '', '', '', '1.234,50', '', '', '', '', '222,21', '18,75'],
  ['', '', '', 'Gjithsej'],
]
const x = parseBook(sheet)!
ok('presja dhjetore në qeliza (1.234,50 dhe 18,75)', x.docs.length === 1 && x.docs[0].net_e === 1234.5 && x.docs[0].net_d === 18.75 && x.docs[0].vat_e === 222.21 && x.docs[0].vat_d === 1.5, JSON.stringify(x))
ok('një fletë pa libër nuk njihet', detectBook([['Data', 'Nr.', 'Partneri']]) === null)

if (failed) {
  console.error(`\n${failed} prova dështuan`)
  process.exit(1)
}
console.log('\nTë gjitha provat e importit të librave kaluan')
