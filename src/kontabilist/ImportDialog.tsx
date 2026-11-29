import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { FileSpreadsheet } from 'lucide-react'
import { Button, Dialog, Select } from '@/components/ui'
import { formatEUR, round2 } from '@/lib/money'
import { DuplicateInvoice, importDocs, PURCHASE_CATEGORIES, saveInvoice, SALE_CATEGORIES, type DocCategory, type DocInput, type DocKind } from './api'
import { BOOK_LABELS } from './atkBooks'
import { parseBook, type BookImportResult } from './atkBookImport'

// Excel import of documents (amounts per rate, one row per invoice).
const COLUMNS = ['Data', 'Nr. i faturës', 'Partneri', 'NUI', 'Nr. TVSH', 'Baza 18%', 'TVSH 18%', 'Baza 8%', 'TVSH 8%', '0%', 'E liruar', 'Kategoria', 'Pagesa', 'Përshkrimi']

const norm = (s: unknown) =>
  String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/ë/g, 'e')
    .replace(/ç/g, 'c')
    .replace(/\s+/g, ' ')

const ALIASES: Record<string, string[]> = {
  date: ['data', 'data e fatures', 'date'],
  no: ['nr. i fatures', 'nr i fatures', 'nr.', 'nr', 'numri', 'fatura', 'nr. fatures'],
  partner: ['partneri', 'blersi', 'bleresi', 'furnitori', 'emri', 'klienti'],
  nui: ['nui', 'nr. biznesit', 'nrb'],
  vatno: ['nr. tvsh', 'nr tvsh', 'numri i tvsh'],
  net_e: ['baza 18%', 'baza 18', 'vlera pa tvsh 18%', '18% baza'],
  vat_e: ['tvsh 18%', 'tvsh 18', '18% tvsh'],
  net_d: ['baza 8%', 'baza 8', 'vlera pa tvsh 8%', '8% baza'],
  vat_d: ['tvsh 8%', 'tvsh 8', '8% tvsh'],
  amt_c: ['0%', 'norma 0', 'zero'],
  amt_a: ['e liruar', 'liruar', 'pa tvsh', 'te liruara'],
  category: ['kategoria', 'lloji'],
  payment: ['pagesa', 'menyra e pageses'],
  description: ['pershkrimi', 'pershkrim', 'shenim'],
}

function toDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  const s = String(v ?? '').trim()
  let m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  return null
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return v
  const s = String(v ?? '').trim().replace(/\s|€/g, '')
  if (!s) return 0
  // 1.234,56 → 1234.56 ; 1234.56 stays
  const t = s.includes(',') && s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

function toCategory(kind: DocKind, v: unknown): DocCategory {
  const s = norm(v)
  const cats = kind === 'sale' ? SALE_CATEGORIES : PURCHASE_CATEGORIES
  return cats.find((c) => norm(c.label) === s || c.value === s || norm(c.label).startsWith(s) && s.length > 3)?.value ?? 'goods'
}

function toPayment(v: unknown): DocInput['payment'] {
  const s = norm(v)
  if (s.startsWith('kesh') || s === 'cash') return 'cash'
  if (s.includes('afat') || s === 'due') return 'due'
  return 'bank'
}

function parseRows(kind: DocKind, data: unknown[][]): { rows: Omit<DocInput, 'id'>[]; errors: string[] } {
  const headerIdx = data.findIndex((r) => r.some((c) => ALIASES.date.includes(norm(c))))
  if (headerIdx < 0) return { rows: [], errors: ['Nuk u gjet rreshti i titujve (duhet të ketë kolonën "Data").'] }
  const head = data[headerIdx].map(norm)
  const col = (key: string) => head.findIndex((h) => ALIASES[key].includes(h))
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, col(k)])) as Record<string, number>
  const get = (r: unknown[], key: string) => (idx[key] >= 0 ? r[idx[key]] : undefined)
  const rows: Omit<DocInput, 'id'>[] = []
  const errors: string[] = []
  data.slice(headerIdx + 1).forEach((r, i) => {
    if (r.every((c) => String(c ?? '').trim() === '')) return
    const line = headerIdx + i + 2
    const date = toDate(get(r, 'date'))
    if (!date) return errors.push(`Rreshti ${line}: data mungon ose nuk njihet`)
    const amounts = { net_e: toNum(get(r, 'net_e')), vat_e: toNum(get(r, 'vat_e')), net_d: toNum(get(r, 'net_d')), vat_d: toNum(get(r, 'vat_d')), amt_c: toNum(get(r, 'amt_c')), amt_a: toNum(get(r, 'amt_a')) }
    if (Object.values(amounts).some((v) => Number.isNaN(v))) return errors.push(`Rreshti ${line}: një shumë nuk është numër`)
    if (Object.values(amounts).every((v) => v === 0)) return errors.push(`Rreshti ${line}: pa shuma`)
    // A base without VAT: fill the VAT from the rate.
    if (amounts.net_e && idx.vat_e < 0) amounts.vat_e = round2(amounts.net_e * 0.18)
    if (amounts.net_d && idx.vat_d < 0) amounts.vat_d = round2(amounts.net_d * 0.08)
    rows.push({
      kind,
      category: toCategory(kind, get(r, 'category')),
      doc_date: date,
      doc_no: String(get(r, 'no') ?? '').trim(),
      partner_name: String(get(r, 'partner') ?? '').trim(),
      partner_nui: String(get(r, 'nui') ?? '').replace(/\D/g, ''),
      partner_vat: String(get(r, 'vatno') ?? '').trim(),
      description: String(get(r, 'description') ?? '').trim(),
      payment: toPayment(get(r, 'payment')),
      ...amounts,
    })
  })
  return { rows, errors }
}

interface BookRun {
  done: number
  imported: number
  duplicates: string[]
  failed: string[]
}

/** Saves the documents of an ATK book one by one: duplicates (same number / supplier) are left out and listed. */
async function importBook(clientId: string, book: BookImportResult, paid: boolean, progress: (r: BookRun) => void): Promise<BookRun> {
  const r: BookRun = { done: 0, imported: 0, duplicates: [], failed: [] }
  for (const d of book.docs) {
    try {
      await saveInvoice(clientId, {
        kind: d.kind,
        doc_type: 'invoice',
        category: d.category as DocCategory,
        doc_date: d.doc_date,
        doc_no: d.doc_no || null,
        partner_name: d.partner_name || null,
        partner_nui: d.partner_nui || null,
        partner_vat: d.partner_vat || null,
        export: d.export,
        vat_deductible: d.vat_deductible,
        vat_flag: d.vat_flag,
        lines: [],
        net_e: d.net_e,
        vat_e: d.vat_e,
        net_d: d.net_d,
        vat_d: d.vat_d,
        amt_c: d.amt_c,
        amt_a: d.amt_a,
        paid_now: paid ? { method: 'bank' } : null,
      })
      r.imported++
    } catch (e) {
      const msg = (e as Error).message
      const who = `Rreshti ${d.line} (${d.doc_no || 'pa numër'}, ${d.partner_name || 'pa emër'})`
      if (e instanceof DuplicateInvoice || /përdoret tashmë|regjistruar tashmë/.test(msg)) r.duplicates.push(who)
      else r.failed.push(`${who}: ${msg}`)
    }
    r.done++
    progress({ ...r })
  }
  return r
}

export function ImportDialog({ clientId, vatRegistered, kind, open, onClose, onDone }: { clientId: string; vatRegistered?: boolean; kind: DocKind; open: boolean; onClose: () => void; onDone: () => void }) {
  const [parsed, setParsed] = useState<{ rows: Omit<DocInput, 'id'>[]; errors: string[]; file: string } | null>(null)
  const [book, setBook] = useState<(BookImportResult & { file: string }) | null>(null)
  const [paid, setPaid] = useState<'paid' | 'open'>('paid')
  const [progress, setProgress] = useState<BookRun | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const run = useMutation({
    mutationFn: () => importDocs(clientId, parsed!.rows),
    onSuccess: () => {
      setParsed(null)
      onDone()
    },
  })
  const runBook = useMutation({
    mutationFn: () => importBook(clientId, book!, paid === 'paid', setProgress),
    onSuccess: (r) => {
      setProgress(r)
      // nothing to look at: close; otherwise stay open on the list of duplicates / errors
      if (!r.duplicates.length && !r.failed.length) {
        reset()
        onDone()
      }
    },
  })

  const reset = () => {
    setParsed(null)
    setBook(null)
    setProgress(null)
    setReadError(null)
    run.reset()
    runBook.reset()
  }
  const close = () => {
    if (runBook.isPending) return
    const imported = (progress?.imported ?? 0) > 0
    reset()
    if (imported) onDone()
    else onClose()
  }

  const pick = async (file: File) => {
    reset()
    try {
      const { readSheet } = await import('read-excel-file/browser')
      const data = (await readSheet(file)) as unknown[][]
      // an ATK book (any of the four templates) is recognised by its header; otherwise the simple table
      const b = parseBook(data)
      if (b) {
        const side = b.book.startsWith('sales') ? 'sale' : 'purchase'
        if (side !== kind) return setReadError(`Ky skedar është “${BOOK_LABELS[b.book]}”. Importoje te ${side === 'sale' ? 'Faturat e shitjes' : 'Blerjet dhe shpenzimet'}.`)
        return setBook({ ...b, file: file.name })
      }
      setParsed({ ...parseRows(kind, data), file: file.name })
    } catch (e) {
      setReadError('Skedari nuk u lexua: ' + (e as Error).message)
    }
  }

  const template = async () => {
    const { default: writeXlsxFile } = await import('write-excel-file/browser')
    const example = kind === 'sale' ? ['01.11.2026', 'F-001', 'Blerësi SH.P.K.', '810000000', '330000000', 100, 18, 0, 0, 0, 0, 'Mallra', 'Bankë', ''] : ['01.11.2026', '123/26', 'Furnitori SH.P.K.', '810000000', '330000000', 100, 18, 50, 4, 0, 0, 'Mall për rishitje', 'Me afat', '']
    await writeXlsxFile(
      [COLUMNS.map((c) => ({ value: c, fontWeight: 'bold' as const })), example.map((v) => (typeof v === 'number' ? { value: v, type: Number } : { value: v, type: String }))] as never,
      { columns: COLUMNS.map((c) => ({ width: Math.max(12, c.length + 4) })) },
    ).toFile(kind === 'sale' ? 'shablloni-shitjet.xlsx' : 'shablloni-blerjet.xlsx')
  }

  const total = parsed?.rows.reduce((a, r) => a + r.net_e + r.vat_e + r.net_d + r.vat_d + r.amt_c + r.amt_a, 0) ?? 0
  const bookTotal = book?.docs.reduce((a, r) => a + r.net_e + r.vat_e + r.net_d + r.vat_d + r.amt_c + r.amt_a, 0) ?? 0
  const bookVat = book?.docs.reduce((a, r) => a + r.vat_e + r.vat_d, 0) ?? 0
  const finished = Boolean(progress && runBook.isSuccess)

  return (
    <Dialog
      open={open}
      onClose={close}
      title={kind === 'sale' ? 'Importo faturat e shitjes' : 'Importo faturat e blerjes'}
      subtitle={`Libri i ${kind === 'sale' ? 'shitjes' : 'blerjes'} i ATK-së (me ose pa TVSH) njihet vetë. Ose një tabelë me kolonat: Data, Nr. i faturës, Partneri, NUI, Nr. TVSH, Baza 18%, TVSH 18%, Baza 8%, TVSH 8%, 0%, E liruar, Kategoria, Pagesa, Përshkrimi.`}
      width="md:max-w-[600px]"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {run.error && <span className="mr-auto text-sm text-warn-700">{(run.error as Error).message}</span>}
          {book ? (
            finished ? (
              <Button onClick={close}>Mbyll</Button>
            ) : (
              <Button disabled={book.docs.length === 0} loading={runBook.isPending} onClick={() => runBook.mutate()}>
                {runBook.isPending && progress ? `${progress.done} / ${book.docs.length}` : `Importo librin (${book.docs.length})`}
              </Button>
            )
          ) : (
            <>
              <Button variant="secondary" onClick={() => void template()}>
                Shkarko shabllonin
              </Button>
              <Button disabled={!parsed || parsed.rows.length === 0} loading={run.isPending} onClick={() => run.mutate()}>
                Importo {parsed?.rows.length ? `(${parsed.rows.length})` : ''}
              </Button>
            </>
          )}
        </div>
      }
    >
      <label className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-field bg-[#F9FAFB] px-4 text-center hover:border-brand-600">
        <FileSpreadsheet className="h-7 w-7 text-brand-600" />
        <span className="font-semibold">{book?.file ?? parsed?.file ?? 'Zgjidh skedarin Excel (.xlsx)'}</span>
        <span className="text-sm text-muted">Libri i ATK-së ose një tabelë me tituj; çdo rresht një faturë.</span>
        <input
          type="file"
          disabled={runBook.isPending}
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void pick(f)
            e.target.value = ''
          }}
        />
      </label>
      {readError && <p className="mt-3 text-sm text-warn-700">{readError}</p>}
      {book && (
        <div className="mt-4 text-sm">
          <p className="font-semibold text-ink">{BOOK_LABELS[book.book]}</p>
          {vatRegistered !== undefined && vatRegistered !== book.book.endsWith('_vat') && (
            <p className="mt-2 rounded-ctl bg-amber-100 px-3 py-2 text-amber-700">
              {vatRegistered ? 'Klienti është në TVSH, por ky është libri pa TVSH: faturat hyjnë pa TVSH.' : 'Klienti nuk është në TVSH, por ky është libri me TVSH. Kontrollo klientin ose skedarin para importit.'}
            </p>
          )}
          <p className="mt-1">
            <strong>{book.docs.length}</strong> fatura gati për import · gjithsej <strong>{formatEUR(bookTotal)}</strong>
            {bookVat > 0 && <> · TVSH {formatEUR(bookVat)}</>}
          </p>
          <p className="mt-1 text-muted">
            TVSH-ja llogaritet nga baza e çdo rreshti (18% / 8%), si në libër. Faturat që janë tashmë në program (i njëjti numër{kind === 'purchase' ? ' dhe furnitor' : ''}) lihen jashtë.
          </p>
          {!progress && (
            <div className="mt-3 max-w-[320px]">
              <Select
                label="Pagesa e faturave"
                value={paid}
                onChange={(e) => setPaid(e.target.value as 'paid' | 'open')}
                options={[
                  { value: 'paid', label: 'Të paguara me bankë' },
                  { value: 'open', label: `Pa ${kind === 'sale' ? 'arkëtuar' : 'paguar'} (borxh)` },
                ]}
              />
            </div>
          )}
          {book.skipped.length > 0 && (
            <div className="mt-3 max-h-[160px] overflow-y-auto rounded-ctl bg-amber-100 px-4 py-3 text-amber-700">
              <div className="font-semibold">{book.skipped.length} rreshta nuk importohen:</div>
              {book.skipped.slice(0, 50).map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
          {progress && (
            <div className="mt-3 rounded-ctl bg-[#F5F7FA] px-4 py-3">
              <div>
                <strong>{progress.imported}</strong> fatura u importuan{progress.done < book.docs.length ? ` · ${progress.done} nga ${book.docs.length}` : ''}
              </div>
              {progress.duplicates.length > 0 && (
                <div className="mt-2 max-h-[120px] overflow-y-auto text-muted">
                  <div className="font-semibold text-ink">{progress.duplicates.length} ishin tashmë në program:</div>
                  {progress.duplicates.slice(0, 50).map((e) => (
                    <div key={e}>{e}</div>
                  ))}
                </div>
              )}
              {progress.failed.length > 0 && (
                <div className="mt-2 max-h-[120px] overflow-y-auto text-warn-700">
                  <div className="font-semibold">{progress.failed.length} nuk u ruajtën:</div>
                  {progress.failed.slice(0, 50).map((e) => (
                    <div key={e}>{e}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {parsed && (
        <div className="mt-4 text-sm">
          <p>
            <strong>{parsed.rows.length}</strong> fatura gati për import · gjithsej <strong>{formatEUR(total)}</strong>
          </p>
          {parsed.errors.length > 0 && (
            <div className="mt-3 max-h-[160px] overflow-y-auto rounded-ctl bg-amber-100 px-4 py-3 text-amber-700">
              <div className="font-semibold">{parsed.errors.length} rreshta nuk merren:</div>
              {parsed.errors.slice(0, 50).map((e) => (
                <div key={e}>{e}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}
