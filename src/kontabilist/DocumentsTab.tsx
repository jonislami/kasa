import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Paperclip, Plus } from 'lucide-react'
import { Badge, Button } from '@/components/ui'
import { cn } from '@/lib/cn'
import { kosovoDateISO } from '@/lib/clock'
import { formatEUR } from '@/lib/money'
import { formatDay } from '@/features/accounting/api'
import { categoryLabel, docNet, docVat, DOC_TYPE_LABELS, fetchDocDetail, fetchDocs, type AnyDocKind, type Client, type Doc, type InvoiceInput } from './api'
import { DataTable, Segments, type Column } from './DataTable'
import { DocDetailDialog, docToInput } from './DocDetail'
import { DocLinesStockDialog } from './InvoiceStockDialog'
import { ImportDialog } from './ImportDialog'
import { InvoiceEditor, newInvoice } from './InvoiceEditor'
import { useHotkey } from './shortcuts'
import { useCan } from './perms'
import { PAY_TONE_CLASS, payState } from './today'

const TITLES: Record<AnyDocKind, { partner: string; empty: string; add: string }> = {
  sale: { partner: 'Blerësi', empty: 'Asnjë faturë shitjeje në këtë periudhë. Krijoje me “Faturë shitjeje” (N) ose importo nga Excel.', add: 'Faturë shitjeje' },
  purchase: { partner: 'Furnitori', empty: 'Asnjë blerje apo shpenzim në këtë periudhë. Regjistroje me “Faturë blerjeje” (N) ose importo nga Excel.', add: 'Faturë blerjeje' },
  proforma: { partner: 'Blerësi', empty: 'Asnjë proformë në këtë periudhë. Proforma nuk hyn në libra; kur paguhet, kthehet në faturë.', add: 'Proformë' },
}

type StatusFilter = 'all' | 'open' | 'overdue' | 'paid'

/** The client's documents of one kind for the period: table, filters, several at once, detail, new invoice. */
export function DocumentsTab({ client, kind, from, to, onChanged }: { client: Client; kind: AnyDocKind; from: string; to: string; onChanged: () => void }) {
  const clientId = client.id
  const [status, setStatus] = useState<StatusFilter>('all')
  const [category, setCategory] = useState<string>('')
  const [edit, setEdit] = useState<InvoiceInput | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  // a purchase just saved with "Regjistro edhe hyrjen në depo": its stock entry, then the invoice
  const [stockId, setStockId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  // opened from "Puna e sotme" to fill a missing NUI / number: back there after saving
  const [fix, setFix] = useState<{ focus: 'nui' | 'no'; back: boolean } | null>(null)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const docs = useQuery({ queryKey: ['client', clientId, 'docs', kind, from, to], queryFn: () => fetchDocs(clientId, kind, from, to) })
  const t = TITLES[kind]
  const all = docs.data ?? []

  const counts = useMemo(
    () => ({
      open: all.filter((d) => Math.abs(d.open) >= 0.005).length,
      overdue: all.filter((d) => (d.overdue_days ?? 0) > 0).length,
      paid: all.filter((d) => d.pay_status === 'paid' || d.pay_status === 'applied').length,
    }),
    [all],
  )
  const categories = useMemo(() => [...new Set(all.map((d) => d.category))].sort(), [all])

  const list = useMemo(
    () =>
      all.filter(
        (d) =>
          (status === 'all' ||
            (status === 'open' && Math.abs(d.open) >= 0.005) ||
            (status === 'overdue' && (d.overdue_days ?? 0) > 0) ||
            (status === 'paid' && (d.pay_status === 'paid' || d.pay_status === 'applied'))) &&
          (!category || d.category === category),
      ),
    [all, status, category],
  )

  const changed = () => {
    void docs.refetch()
    onChanged()
  }
  const today = kosovoDateISO()
  const noVatSales = kind !== 'purchase' && !client.vat_registered
  const can = useCan()
  const canNew = kind === 'purchase' ? can('purchases.edit') : can('sales.issue')
  const start = () => {
    if (canNew) setEdit(newInvoice(kind, today >= from && today <= to ? today : to))
  }
  useHotkey('n', start)

  // "?new=1" from the dashboard, "?doc=<id>" from the global search
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    const doc = params.get('doc')
    const st = params.get('status')
    if (st === 'open' || st === 'overdue' || st === 'paid') setStatus(st)
    const fixParam = params.get('fix')
    if (params.get('new') !== '1' && !doc && !st) return
    if (doc && (fixParam === 'nui' || fixParam === 'no')) {
      const back = params.get('back') === '1'
      void fetchDocDetail(doc)
        .then((x) => {
          setFix({ focus: fixParam, back })
          setEdit(docToInput(x, client.vat_registered))
        })
        .catch(() => setOpenId(doc))
    } else if (doc) setOpenId(doc)
    else if (params.get('new') === '1') setEdit(newInvoice(kind, today))
    for (const k of ['new', 'doc', 'status', 'fix', 'back']) params.delete(k)
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const columns: Column<Doc>[] = [
    { id: 'date', label: 'Data', width: 96, sort: (d) => d.doc_date, text: (d) => formatDay(d.doc_date), render: (d) => <span className="tabular-nums">{formatDay(d.doc_date)}</span> },
    {
      id: 'no',
      label: 'Nr.',
      width: 110,
      sort: (d) => d.doc_no ?? '',
      text: (d) => d.doc_no ?? '',
      render: (d) => (
        <span className="tabular-nums">
          {d.doc_no || '—'}
          {d.files > 0 && <Paperclip className="ml-1 inline h-3 w-3 text-muted" />}
        </span>
      ),
    },
    {
      id: 'partner',
      label: t.partner,
      fixed: true,
      width: 240,
      text: (d) => `${d.partner_name ?? ''} ${d.description ?? ''}`,
      sort: (d) => (d.partner_name ?? '').toLowerCase(),
      render: (d) => (
        <span className="block truncate">
          <span className="font-medium">{d.partner_name || '—'}</span>
          {d.doc_type !== 'invoice' && (
            <span className="ml-1.5 text-[12px] text-amber-700">
              {DOC_TYPE_LABELS[d.doc_type]}
              {d.ref_doc_no ? ` për ${d.ref_doc_no}` : ''}
            </span>
          )}
        </span>
      ),
    },
    { id: 'nui', label: 'NUI', width: 104, text: (d) => d.partner_nui ?? '', render: (d) => <span className="tabular-nums">{d.partner_nui || '—'}</span> },
    { id: 'desc', label: 'Përshkrimi', hidden: true, width: 200, text: (d) => d.description ?? '', render: (d) => <span className="text-muted">{d.description || '—'}</span> },
    { id: 'cat', label: 'Kategoria', width: 130, text: (d) => categoryLabel(kind, d.category), render: (d) => categoryLabel(kind, d.category) },
    // a company outside VAT: its sales have no base / VAT columns (nothing to split)
    ...(noVatSales
      ? []
      : ([
          { id: 'net', label: 'Baza', width: 110, money: docNet, render: (d) => formatEUR(docNet(d)) },
          { id: 'vat', label: 'TVSH', width: 100, money: docVat, render: (d) => (docVat(d) ? formatEUR(docVat(d)) : '—') },
        ] as Column<Doc>[])),
    { id: 'total', label: 'Totali', width: 116, money: (d) => d.total, render: (d) => <span className="font-semibold">{formatEUR(d.total)}</span> },
    ...(kind !== 'proforma'
      ? ([
          {
            id: 'open',
            label: 'Mbetet',
            width: 110,
            money: (d) => d.open,
            render: (d) => {
              const st = payState(d, today)
              return st.tone === 'paid' ? <span className="text-muted">—</span> : <span className={cn(st.tone === 'late' && 'font-semibold text-warn-700')}>{formatEUR(d.open)}</span>
            },
          },
          { id: 'due', label: 'Afati', width: 96, sort: (d) => d.due_date ?? '', text: (d) => (d.due_date ? formatDay(d.due_date) : ''), render: (d) => (d.due_date ? <span className="tabular-nums">{formatDay(d.due_date)}</span> : '—') },
          {
            id: 'status',
            label: 'Statusi',
            width: 230,
            sort: (d) => (d.overdue_days ?? 0) * 1000 + (d.pay_status === 'unpaid' ? 2 : d.pay_status === 'partial' ? 1 : 0),
            text: (d) => {
              const st = payState(d, today)
              return [st.label, st.late].filter(Boolean).join(' · ')
            },
            render: (d) => {
              const st = payState(d, today)
              return (
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={cn('truncate rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS[st.tone === 'late' ? 'neutral' : st.tone])}>{st.label}</span>
                  {st.late && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS.late)}>{st.late}</span>}
                </span>
              )
            },
          },
        ] as Column<Doc>[])
      : ([{ id: 'conv', label: 'Statusi', width: 110, text: (d) => (d.converted_to ? 'Faturuar' : 'E hapur'), render: (d) => (d.converted_to ? <Badge tone="success">Faturuar</Badge> : <Badge>E hapur</Badge>) }] as Column<Doc>[])),
  ]

  return (
    <>
      <DataTable
        id={`docs-${kind}`}
        rows={list}
        columns={columns}
        rowKey={(d) => d.id}
        onOpen={(d) => setOpenId(d.id)}
        selectable
        loading={docs.isLoading}
        error={docs.error ? (docs.error as Error).message : null}
        empty={t.empty}
        exportName={`${client.name} ${kind === 'sale' ? 'shitjet' : kind === 'purchase' ? 'blerjet' : 'proformat'} ${from}_${to}`}
        title={kind === 'sale' ? 'Faturat e shitjes' : kind === 'purchase' ? 'Blerjet dhe shpenzimet' : 'Faturat proformë'}
        filters={
          <>
            {kind !== 'proforma' && (
              <Segments
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all', label: 'Të gjitha', count: all.length },
                  { value: 'open', label: kind === 'sale' ? 'Pa arkëtuar' : 'Pa paguar', count: counts.open },
                  { value: 'overdue', label: 'Me vonesë', count: counts.overdue },
                  { value: 'paid', label: 'Të paguara', count: counts.paid },
                ]}
              />
            )}
            {categories.length > 1 && (
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-[44px] rounded-ctl border border-field bg-white px-2 text-[16px] md:h-8 md:text-[13px]" aria-label="Kategoria">
                <option value="">Të gjitha kategoritë</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(kind, c)}
                  </option>
                ))}
              </select>
            )}
          </>
        }
        excel={{ onImport: kind !== 'proforma' && canNew ? () => setImportOpen(true) : undefined, allRows: all }}
        actions={
          <>
            {canNew && (
              <Button size="sm" onClick={start} title="Dokument i ri (N)">
                <Plus className="h-4 w-4" /> {t.add}
              </Button>
            )}
          </>
        }
      />

      <InvoiceEditor
        clientId={clientId}
        companyVat={client.vat_registered}
        value={edit}
        focus={fix?.focus}
        onClose={() => {
          setEdit(null)
          if (fix?.back) navigate(-1)
          setFix(null)
        }}
        onSaved={(id, _no, opts) => {
          setEdit(null)
          changed()
          void qc.invalidateQueries({ queryKey: ['acc-today'] })
          if (fix?.back) navigate(-1)
          else if (opts?.stock) setStockId(id)
          else setOpenId(id)
          setFix(null)
        }}
      />
      {stockId && (
        <DocLinesStockDialog
          open
          client={client}
          docId={stockId}
          onClose={() => {
            setOpenId(stockId)
            setStockId(null)
            changed()
          }}
        />
      )}
      <DocDetailDialog
        docId={openId}
        client={client}
        onClose={() => setOpenId(null)}
        onEdit={(inv) => {
          setOpenId(null)
          setEdit(inv)
        }}
        onChanged={changed}
      />
      {kind !== 'proforma' && (
        <ImportDialog
          clientId={clientId}
          vatRegistered={client.vat_registered}
          kind={kind}
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onDone={() => {
            setImportOpen(false)
            changed()
          }}
        />
      )}
    </>
  )
}
