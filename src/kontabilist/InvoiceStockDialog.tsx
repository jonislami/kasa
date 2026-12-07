import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PackagePlus, Store, Warehouse } from 'lucide-react'
import { Badge, Button, DecimalInput, Dialog, Input, Select } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { VAT_RATES, type VatCode } from '@/lib/vat'
import { unitLabel } from '@/lib/units'
import { formatDay } from '@/features/accounting/api'
import type { Client } from './api'
import { fetchDocLines, fetchItems, fetchWarehouses, postDoc, qtyFmt } from './inventory'
import {
  barcodeIn,
  DailyNotMigrated,
  DuplicateStock,
  fetchKasaEntryOf,
  fetchKasaProducts,
  inventoryInFromDoc,
  kasaStockEntry,
  matchProduct,
  type KasaEntryLine,
} from './daily'

/** One goods line of a purchase invoice (from the scan or from the invoice's lines). */
export interface StockLine {
  key: string
  /** the invoice line, when the invoice has lines (the own inventory then keeps the link line → move) */
  line_id?: string
  description: string
  quantity: number
  unit: string | null
  /** without VAT */
  unit_cost: number
  vat_code: VatCode
}

interface Row {
  pick: string // product / item id | 'new' | 'skip'
  name: string
  barcode: string
  qty: number
  cost: number // Kasa: with VAT; inventory: without VAT
  sale: number
}

const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10000) / 10000

/**
 * The goods of a purchase invoice into stock: the KontoSef till (SEF) of a linked company – existing products get
 * the quantity, new ones join the catalog – or the company's own inventory. Each line is checked before it goes in;
 * an invoice goes in once.
 */
export function InvoiceStockDialog({
  open,
  onClose,
  client,
  doc,
  lines,
}: {
  open: boolean
  onClose: () => void
  client: Client
  doc: { id: string; doc_no: string | null; partner_name: string | null; doc_date: string } | null
  lines: StockLine[]
}) {
  const qc = useQueryClient()
  const linked = client.link_status === 'approved' && Boolean(client.kasa_business_id)
  const [target, setTarget] = useState<'kasa' | 'inventory'>(linked ? 'kasa' : 'inventory')
  const kasa = useQuery({ queryKey: ['client', client.id, 'kasa-products'], queryFn: () => fetchKasaProducts(client.id), enabled: open && linked, retry: false })
  const entry = useQuery({ queryKey: ['kasa-entry', doc?.id], queryFn: () => fetchKasaEntryOf(doc!.id), enabled: open && linked && Boolean(doc), retry: false })
  const items = useQuery({ queryKey: ['client', client.id, 'items'], queryFn: () => fetchItems(client.id), enabled: open && target === 'inventory' })
  const whs = useQuery({ queryKey: ['client', client.id, 'warehouses'], queryFn: () => fetchWarehouses(client.id), enabled: open && target === 'inventory' })
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [wh, setWh] = useState('')
  const [done, setDone] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setTarget(linked ? 'kasa' : 'inventory')
      setDone(null)
    }
  }, [open, linked, doc?.id])

  // proposals for each line: the matching product of the till / item of the inventory, or a new one
  useEffect(() => {
    if (!open) return
    const list = target === 'kasa' ? (kasa.data ?? []).filter((p) => p.kind === 'product') : (items.data ?? []).filter((i) => i.active)
    if (target === 'kasa' ? !kasa.data : !items.data) return
    setRows(
      Object.fromEntries(
        lines.map((l) => {
          const m = matchProduct(l.description, list as { id: string; name: string; barcode?: string | null; sku?: string | null }[])
          const gross = r4(l.unit_cost * (1 + VAT_RATES[l.vat_code]))
          return [
            l.key,
            {
              pick: m?.id ?? (l.quantity > 0 ? 'new' : 'skip'),
              name: l.description.replace(/\b\d{8,14}\b/, '').trim() || l.description,
              barcode: barcodeIn(l.description) ?? '',
              qty: l.quantity,
              cost: target === 'kasa' ? gross : r4(l.unit_cost),
              sale: 0,
            },
          ]
        }),
      ),
    )
  }, [open, target, kasa.data, items.data, lines])

  const set = (key: string, p: Partial<Row>) => setRows((r) => ({ ...r, [key]: { ...r[key], ...p } }))
  const chosen = lines.filter((l) => rows[l.key] && rows[l.key].pick !== 'skip')
  const missingSale = target === 'kasa' ? chosen.filter((l) => rows[l.key].pick === 'new' && !(rows[l.key].sale > 0)) : []
  const badQty = chosen.filter((l) => !(rows[l.key].qty > 0))

  const options = useMemo(() => {
    const base = [
      { value: 'new', label: target === 'kasa' ? '+ Produkt i ri në arkë' : '+ Artikull i ri' },
      { value: 'skip', label: '— mos e fut (shërbim, transport…)' },
    ]
    if (target === 'kasa')
      return [...base, ...(kasa.data ?? []).filter((p) => p.kind === 'product').map((p) => ({ value: p.id, label: `${p.name}${p.barcode ? ` · ${p.barcode}` : ''} · stok ${qtyFmt(p.stock)}` }))]
    return [...base, ...(items.data ?? []).filter((i) => i.active).map((i) => ({ value: i.id, label: `${i.name}${i.sku ? ` · ${i.sku}` : ''}` }))]
  }, [target, kasa.data, items.data])

  const post = useMutation({
    mutationFn: async () => {
      if (!doc) throw new Error('Fatura nuk u gjet')
      if (target === 'kasa') {
        const payload: KasaEntryLine[] = chosen.map((l) => {
          const r = rows[l.key]
          return r.pick === 'new'
            ? { new_product: { name: r.name, barcode: r.barcode || null, unit: l.unit, sale_price: r2(r.sale), vat_code: l.vat_code }, quantity: r.qty, unit_cost: r4(r.cost) }
            : { product_id: r.pick, quantity: r.qty, unit_cost: r4(r.cost) }
        })
        const res = await kasaStockEntry(doc.id, payload)
        return `U fut në stokun e arkës si hyrja #${res.entry_no}: ${res.items} artikuj${res.new_products ? `, nga të cilët ${res.new_products} të rinj në katalog` : ''}. Arka e merr ndryshimin në sinkronizimin e radhës.`
      }
      // own inventory: invoice lines keep their link (line → move); lines read by the scan go in by the invoice
      if (lines.every((l) => l.line_id)) {
        const nOk = await postDoc({
          doc_id: doc.id,
          warehouse_id: wh || null,
          lines: chosen.map((l) => {
            const r = rows[l.key]
            return r.pick === 'new' ? { line_id: l.line_id!, new_item: { name: r.name, sku: r.barcode || undefined, unit: l.unit ?? undefined }, qty: r.qty } : { line_id: l.line_id!, item_id: r.pick, qty: r.qty }
          }),
        })
        return `U futën në inventar ${nOk} rreshta.`
      }
      const nOk = await inventoryInFromDoc(
        doc.id,
        chosen.map((l) => {
          const r = rows[l.key]
          return r.pick === 'new'
            ? { new_item: { name: r.name, barcode: r.barcode || null, unit: l.unit ? unitLabel(l.unit) : 'copë', vat_code: l.vat_code }, qty: r.qty, unit_cost: r4(r.cost), description: l.description }
            : { item_id: r.pick, qty: r.qty, unit_cost: r4(r.cost), description: l.description }
        }),
        wh || null,
      )
      return `U futën në inventar ${nOk} rreshta.`
    },
    onSuccess: (msg) => {
      setDone(msg)
      void qc.invalidateQueries({ queryKey: ['client', client.id] })
      void qc.invalidateQueries({ queryKey: ['kasa-entry', doc?.id] })
    },
  })

  const inKasa = target === 'kasa' && entry.data
  const loading = target === 'kasa' ? kasa.isLoading : items.isLoading
  const err = post.error ?? (target === 'kasa' ? kasa.error : items.error)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Fute në stok – ${doc?.doc_no ?? 'fatura e blerjes'}`}
      subtitle={doc ? `${doc.partner_name ?? ''} · ${formatDay(doc.doc_date)}` : undefined}
      width="md:max-w-[880px]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted">
            {!done && chosen.length > 0 && `${chosen.length} nga ${lines.length} rreshta hyjnë në stok`}
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              {done || inKasa ? 'Mbyll' : 'Më vonë'}
            </Button>
            {!done && !inKasa && (
              <Button loading={post.isPending} disabled={!chosen.length || missingSale.length > 0 || badQty.length > 0 || loading} onClick={() => post.mutate()}>
                <PackagePlus className="h-4 w-4" /> Konfirmo dhe fute në stok
              </Button>
            )}
          </div>
        </div>
      }
    >
      {done ? (
        <div className="flex items-start gap-3 rounded-ctl bg-brand-100 px-4 py-3 text-brand-600">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="text-sm">{done}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {linked && (
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['kasa', 'Arka KontoSef (SEF)', Store],
                  ['inventory', 'Inventari i kompanisë', Warehouse],
                ] as const
              ).map(([k, l, Icon]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTarget(k)}
                  className={cn('flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold', target === k ? 'border-brand-600 bg-brand-100 text-brand-600' : 'border-line bg-white text-muted')}
                >
                  <Icon className="h-4 w-4" /> {l}
                </button>
              ))}
            </div>
          )}
          {target === 'kasa' && (
            <p className="text-sm text-muted">
              Produktet ekzistuese marrin sasinë e blerë; të rinjtë shtohen në katalogun e arkës me çmimin e shitjes që shkruani. Arka (programi SEF) i merr vetë në
              sinkronizimin e radhës.
            </p>
          )}
          {inKasa && (
            <p className="rounded-ctl bg-brand-100 px-4 py-3 text-sm text-brand-600">
              Kjo faturë është futur tashmë në stokun e arkës si hyrja #{entry.data!.entry_no} ({entry.data!.items} artikuj, {formatEUR(entry.data!.total)}). Nuk futet dy herë.
            </p>
          )}
          {target === 'inventory' && (whs.data?.filter((w) => w.active).length ?? 0) > 1 && (
            <Select label="Depoja" value={wh} onChange={(e) => setWh(e.target.value)} options={[{ value: '', label: 'Depoja kryesore' }, ...(whs.data ?? []).filter((w) => w.active).map((w) => ({ value: w.id, label: w.name }))]} />
          )}
          {loading ? (
            <p className="py-6 text-center text-muted">Duke kërkuar artikujt…</p>
          ) : (
            !inKasa &&
            lines.map((l) => {
              const r = rows[l.key]
              if (!r) return null
              const skip = r.pick === 'skip'
              return (
                <div key={l.key} className={cn('grid gap-2 rounded-card border border-line p-3', skip && 'opacity-60')}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="font-medium">{l.description}</div>
                    <div className="text-xs text-muted">
                      {qtyFmt(l.quantity)} {l.unit ? unitLabel(l.unit) : ''} · {formatEUR(l.unit_cost)}/njësi pa TVSH · TVSH {l.vat_code}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_120px_140px]">
                    <Select aria-label="Artikulli" value={r.pick} onChange={(e) => set(l.key, { pick: e.target.value })} options={options} />
                    {!skip && <DecimalInput aria-label="Sasia" placeholder="Sasia" decimals={0} value={r.qty} onValue={(v) => set(l.key, { qty: v })} />}
                    {!skip && (
                      <DecimalInput aria-label={target === 'kasa' ? 'Kosto me TVSH' : 'Kosto pa TVSH'} placeholder="Kosto" decimals={2} value={r.cost} onValue={(v) => set(l.key, { cost: v })} />
                    )}
                  </div>
                  {r.pick === 'new' && (
                    <div className="grid gap-2 sm:grid-cols-[1fr_180px_140px]">
                      <Input label="Emri në katalog" value={r.name} onChange={(e) => set(l.key, { name: e.target.value })} />
                      <Input label="Barkodi / kodi" value={r.barcode} onChange={(e) => set(l.key, { barcode: e.target.value.trim() })} />
                      {target === 'kasa' && (
                        <DecimalInput label="Çmimi i shitjes (me TVSH)" decimals={2} value={r.sale} onValue={(v) => set(l.key, { sale: v })} error={!(r.sale > 0) ? 'Shkruaj çmimin' : undefined} />
                      )}
                    </div>
                  )}
                  {!skip && <div className="text-right text-xs text-muted">{target === 'kasa' ? 'kosto me TVSH' : 'kosto pa TVSH'} · gjithsej {formatEUR(r2(r.qty * r.cost))}</div>}
                </div>
              )
            })
          )}
          {!loading && !inKasa && target === 'kasa' && (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone="success">{chosen.filter((l) => rows[l.key]?.pick !== 'new').length} ekzistues</Badge>
              <Badge tone="info">{chosen.filter((l) => rows[l.key]?.pick === 'new').length} të rinj</Badge>
              <Badge>{lines.length - chosen.length} jashtë stokut</Badge>
            </div>
          )}
        </div>
      )}
      {err && (
        <p className="mt-3 text-sm text-warn-700">{err instanceof DuplicateStock || err instanceof DailyNotMigrated ? err.message : (err as Error).message}</p>
      )}
    </Dialog>
  )
}

/** The same for an invoice that has its lines (Fute në stok on the invoice). */
export function DocLinesStockDialog({ open, onClose, client, docId }: { open: boolean; onClose: () => void; client: Client; docId: string }) {
  const q = useQuery({ queryKey: ['client', client.id, 'doc-lines', docId], queryFn: () => fetchDocLines(docId), enabled: open })
  const lines = useMemo<StockLine[]>(
    () =>
      (q.data?.lines ?? []).map((l) => ({ key: l.id, line_id: l.id, description: l.description, quantity: l.quantity, unit: l.unit, unit_cost: l.quantity ? r4(l.net / l.quantity) : l.unit_price, vat_code: l.vat_code })),
    [q.data],
  )
  if (!open) return null
  if (!q.data)
    return (
      <Dialog open={open} onClose={onClose} title="Fute në stok">
        <p className={q.error ? 'text-sm text-warn-700' : 'py-6 text-center text-muted'}>{q.error ? (q.error as Error).message : 'Duke ngarkuar…'}</p>
      </Dialog>
    )
  return <InvoiceStockDialog open={open} onClose={onClose} client={client} doc={q.data.doc} lines={lines} />
}
