import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, PackagePlus, Store, Tag, Warehouse } from 'lucide-react'
import { Badge, Button, DecimalInput, Dialog, Input, Select } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatEUR, formatPrice } from '@/lib/money'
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
  /** ATK category of the line, when known (services stay out of the stock) */
  category_code?: string | null
  /** the line is in the stock already (it goes in once) */
  posted?: boolean
  /** the item the line was matched to / went in as */
  item_id?: string | null
}

// ATK categories that are services, not goods (src/lib/atk/catalog.ts)
const SERVICE_CATEGORIES = new Set(['SM', 'SJ', 'ST', 'SK', 'SMK', 'STR', 'SEA', 'SHN', 'SHB', 'STI', 'SHT', 'SUA', 'SHZ', 'SHM', 'SHH', 'SFV', 'RPK', 'HT', 'KS', 'EE'])
const SERVICE_UNITS = new Set(['orë', 'ore', 'hur', 'orë pune', 'op', 'ditë', 'dite', 'day', 'ditë pune', 'dp', 'muaj', 'mon', 'vite', 'ann', 'minutë', 'min', 'sekondë', 'sec', 'udhëtim', 'udh', 'km', 'kmt', 'kwh', 'përdorim', 'prd', 'vlerë monetare', 'm4'])
const SERVICE_WORDS = /\b(transport\w*|dërges\w*|derges\w*|shërbim\w*|sherbim\w*|montim\w*|instalim\w*|servis\w*|riparim\w*|qira\w*|qera\w*|konsulenc\w*|abonim\w*|mirëmbajtj\w*|punë dore|pune dore|komision\w*|transferim\w*|shipping|freight|delivery|service)\b/i

/** A line that is a service (transport, work, rent…): it does not go into the stock. */
export function isServiceLine(l: { description: string; unit?: string | null; category_code?: string | null }) {
  const cat = (l.category_code ?? '').split('#')[0].toUpperCase()
  if (cat && SERVICE_CATEGORIES.has(cat)) return true
  if (l.unit && SERVICE_UNITS.has(l.unit.trim().toLowerCase())) return true
  return SERVICE_WORDS.test(l.description)
}

// units of a pack, box or carton: such a line can go into stock by the piece
const PACK_UNITS = /^(pako|pk|paketë|pakete|paket|kuti|xbx|karton|set|box|pack|pck)$/i

/** Pieces in one pack, read from the line's name: "1/24" or "12/1" → 24 / 12, "6x1.5L" → 6, "24 copë" → 24. 0 = not known. */
export function piecesPerPack(l: { description: string; unit?: string | null }): number {
  if (!l.unit || !PACK_UNITS.test(l.unit.trim())) return 0
  const ok = (n: number) => (n >= 2 && n <= 500 ? n : 0)
  const d = l.description
  // "1/2 L" is half a litre, not a pack
  const frac = d.match(/(?:^|\s)(\d{1,3})\s*\/\s*(\d{1,3})(?![\d.,])(?!\s*(?:l|lt|ltr|kg|g|gr|ml|cl)\b)/i)
  if (frac) {
    const a = Number(frac[1])
    const b = Number(frac[2])
    if (a === 1) return ok(b)
    if (b === 1) return ok(a)
  }
  const times = d.match(/(?:^|\s)(\d{1,3})\s*[x×]\s*\d/i) ?? d.match(/[x×]\s*(\d{1,3})(?![\d.,])/i)
  if (times) return ok(Number(times[1]))
  const pcs = d.match(/(\d{1,3})\s*(?:copë|cope|copa|cp|pcs|kom)\b/i)
  return pcs ? ok(Number(pcs[1])) : 0
}

interface Row {
  pick: string // product / item id | 'new' | 'skip' | 'done' (in the stock already)
  service: boolean
  /** "Cakto çmimin" opened for a new inventory item */
  pricing: boolean
  name: string
  barcode: string
  qty: number // as on the invoice (packs, when bought by the pack)
  cost: number // per invoice unit – Kasa: with VAT; inventory: without VAT
  sale: number // per stock unit (a piece, when the pack is split)
  /** pieces in one pack: > 1 = the line goes into stock by the piece (qty × pack, cost ÷ pack) */
  pack: number
}

/** What goes into stock for a row: quantity and cost per stock unit. */
const stockOf = (r: Row) => (r.pack > 1 ? { qty: r.qty * r.pack, cost: r4(r.cost / r.pack) } : { qty: r.qty, cost: r4(r.cost) })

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
  unitCostOk = true,
}: {
  /** the server takes a cost per piece for invoice lines (0069); without it a pack cannot be split there */
  unitCostOk?: boolean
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
          const known = target === 'inventory' && l.item_id && list.some((x) => x.id === l.item_id) ? { id: l.item_id } : null
          const m = known ?? matchProduct(l.description, list as { id: string; name: string; barcode?: string | null; sku?: string | null }[])
          const gross = r4(l.unit_cost * (1 + VAT_RATES[l.vat_code]))
          const service = isServiceLine(l)
          const pack = service ? 0 : piecesPerPack(l)
          const clean = l.description.replace(/\b\d{8,14}\b/, '').trim() || l.description
          return [
            l.key,
            {
              pick: target === 'inventory' && l.posted ? 'done' : service || !(l.quantity > 0) ? 'skip' : m?.id ?? 'new',
              service,
              pricing: false,
              name: pack > 1 ? clean.replace(/(?:^|\s)\d{1,3}\s*\/\s*\d{1,3}(?![\d.,])/, ' ').replace(/\s+/g, ' ').trim() || clean : clean,
              pack,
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
  const chosen = lines.filter((l) => rows[l.key] && rows[l.key].pick !== 'skip' && rows[l.key].pick !== 'done')
  const doneLines = lines.filter((l) => rows[l.key]?.pick === 'done')
  const services = lines.filter((l) => rows[l.key]?.service && rows[l.key].pick === 'skip')
  const noPrice = target === 'inventory' ? chosen.filter((l) => rows[l.key].pick === 'new' && !(rows[l.key].sale > 0)) : []
  const missingSale = target === 'kasa' ? chosen.filter((l) => rows[l.key].pick === 'new' && !(rows[l.key].sale > 0)) : []
  const badQty = chosen.filter((l) => !(rows[l.key].qty > 0))
  // invoice lines split by the piece need 0069 on the server (cost per piece)
  const byLines = target === 'inventory' && lines.every((l) => l.line_id)
  const needs0069 = byLines && !unitCostOk ? chosen.filter((l) => rows[l.key].pack > 1) : []
  const unitOf = (l: StockLine, r: Row) => (r.pack > 1 ? 'copë' : l.unit)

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
          const s = stockOf(r)
          return r.pick === 'new'
            ? { new_product: { name: r.name, barcode: r.barcode || null, unit: unitOf(l, r), sale_price: r2(r.sale), vat_code: l.vat_code }, quantity: s.qty, unit_cost: s.cost }
            : { product_id: r.pick, quantity: s.qty, unit_cost: s.cost }
        })
        const res = await kasaStockEntry(doc.id, payload)
        return `U fut në stokun e arkës si hyrja #${res.entry_no}: ${res.items} artikuj${res.new_products ? `, nga të cilët ${res.new_products} të rinj në katalog` : ''}. Arka e merr ndryshimin në sinkronizimin e radhës.`
      }
      // own inventory: invoice lines keep their link (line → move); lines read by the scan go in by the invoice
      if (byLines) {
        const nOk = await postDoc({
          doc_id: doc.id,
          warehouse_id: wh || null,
          lines: chosen.map((l) => {
            const r = rows[l.key]
            const s = stockOf(r)
            const cost = r.pack > 1 ? { unit_cost: s.cost } : {}
            return r.pick === 'new'
              ? { line_id: l.line_id!, new_item: { name: r.name, sku: r.barcode || undefined, barcode: r.barcode || undefined, unit: unitOf(l, r) ?? undefined, ...(r.sale > 0 ? { sale_price: r2(r.sale) } : {}) }, qty: s.qty, ...cost }
              : { line_id: l.line_id!, item_id: r.pick, qty: s.qty, ...cost }
          }),
        })
        return `U futën në inventar ${nOk} rreshta${noPrice.length ? ` (${noPrice.length} artikuj të rinj pa çmim shitjeje – caktoje te Artikujt)` : ''}.`
      }
      const nOk = await inventoryInFromDoc(
        doc.id,
        chosen.map((l) => {
          const r = rows[l.key]
          const s = stockOf(r)
          const unit = unitOf(l, r)
          return r.pick === 'new'
            ? { new_item: { name: r.name, barcode: r.barcode || null, unit: unit ? unitLabel(unit) : 'copë', vat_code: l.vat_code, sale_price: r.sale > 0 ? r2(r.sale) : null }, qty: s.qty, unit_cost: s.cost, description: l.description }
            : { item_id: r.pick, qty: s.qty, unit_cost: s.cost, description: l.description }
        }),
        wh || null,
      )
      return `U futën në inventar ${nOk} rreshta${noPrice.length ? ` (${noPrice.length} artikuj të rinj pa çmim shitjeje – caktoje te Artikujt)` : ''}.`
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
              <Button loading={post.isPending} disabled={!chosen.length || missingSale.length > 0 || badQty.length > 0 || needs0069.length > 0 || loading} onClick={() => post.mutate()}>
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
              if (r.pick === 'done')
                return (
                  <div key={l.key} className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-bg px-3 py-2 text-sm">
                    <span className="font-medium">{l.description}</span>
                    <Badge tone="success">në stok tashmë</Badge>
                  </div>
                )
              const skip = r.pick === 'skip'
              return (
                <div key={l.key} className={cn('grid gap-2 rounded-card border border-line p-3', skip && 'opacity-60')}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {l.description}
                      {r.service && <Badge>shërbim – jashtë stokut</Badge>}
                    </div>
                    <div className="text-xs text-muted">
                      {qtyFmt(l.quantity)} {l.unit ? unitLabel(l.unit) : ''} · {formatEUR(l.unit_cost)}/njësi pa TVSH · TVSH {l.vat_code}
                    </div>
                  </div>
                  <div className="grid items-end gap-2 sm:grid-cols-[1fr_100px_110px_130px]">
                    <Select label="Artikulli" value={r.pick} onChange={(e) => set(l.key, { pick: e.target.value })} options={options} />
                    {!skip && <DecimalInput label={`Sasia (${l.unit ? unitLabel(l.unit) : 'njësi'})`} decimals={0} value={r.qty} onValue={(v) => set(l.key, { qty: v })} />}
                    {!skip && (
                      <DecimalInput
                        label="Copë në pako"
                        placeholder="—"
                        decimals={0}
                        value={r.pack || 0}
                        onValue={(v) => set(l.key, { pack: v > 1 ? v : 0 })}
                        title="Sa copë ka një pako/kuti: stoku hyn me copë (sasia × copët, kosto ÷ copët). Lëre bosh që të hyjë si në faturë."
                      />
                    )}
                    {!skip && (
                      <DecimalInput label={target === 'kasa' ? 'Kosto me TVSH' : 'Kosto pa TVSH'} decimals={2} value={r.cost} onValue={(v) => set(l.key, { cost: v })} />
                    )}
                  </div>
                  {!skip && r.pack > 1 && (
                    <div className="rounded-ctl bg-brand-100 px-3 py-2 text-[13px] text-brand-600">
                      Hyn në stok me copë: {qtyFmt(r.qty)} × {r.pack} = <b>{qtyFmt(stockOf(r).qty)} copë</b> · {formatPrice(stockOf(r).cost)}/copë {target === 'kasa' ? 'me TVSH' : 'pa TVSH'}
                      {r.pick === 'new' && ' · artikulli i ri krijohet me njësinë copë'}
                    </div>
                  )}
                  {r.pick === 'new' && (
                    <div className="grid gap-2 sm:grid-cols-[1fr_180px_140px]">
                      <Input label="Emri në katalog" value={r.name} onChange={(e) => set(l.key, { name: e.target.value })} />
                      <Input label="Barkodi / kodi" value={r.barcode} onChange={(e) => set(l.key, { barcode: e.target.value.trim() })} />
                      {target === 'kasa' ? (
                        <DecimalInput label={r.pack > 1 ? 'Çmimi i shitjes për copë' : 'Çmimi i shitjes (me TVSH)'} decimals={2} value={r.sale} onValue={(v) => set(l.key, { sale: v })} error={!(r.sale > 0) ? 'Shkruaj çmimin' : undefined} />
                      ) : r.pricing || r.sale > 0 ? (
                        <DecimalInput label={r.pack > 1 ? 'Çmimi i shitjes për copë' : 'Çmimi i shitjes (me TVSH)'} decimals={2} value={r.sale} onValue={(v) => set(l.key, { sale: v })} />
                      ) : (
                        <div className="flex flex-col justify-end gap-1">
                          <span className="text-xs text-amber-700">Pa çmim shitjeje</span>
                          <Button size="sm" variant="secondary" onClick={() => set(l.key, { pricing: true })}>
                            <Tag className="h-4 w-4" /> Cakto çmimin
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                  {!skip && <div className="text-right text-xs text-muted">{target === 'kasa' ? 'kosto me TVSH' : 'kosto pa TVSH'} · gjithsej {formatEUR(r2(r.qty * r.cost))}</div>}
                  {needs0069.includes(l) && <p className="text-xs text-warn-700">Për ta futur me copë duhet migrimi 0069 në databazë. Hiqe "Copë në pako" që ta futësh si pako.</p>}
                </div>
              )
            })
          )}
          {!loading && !inKasa && (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone="success">{chosen.filter((l) => rows[l.key]?.pick !== 'new').length} ekzistues</Badge>
              <Badge tone="info">{chosen.filter((l) => rows[l.key]?.pick === 'new').length} të rinj</Badge>
              {services.length > 0 && <Badge>{services.length} shërbime jashtë stokut</Badge>}
              {doneLines.length > 0 && <Badge tone="success">{doneLines.length} në stok tashmë</Badge>}
              {noPrice.length > 0 && <Badge tone="amber">{noPrice.length} pa çmim shitjeje</Badge>}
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
      (q.data?.lines ?? []).map((l) => ({
        key: l.id,
        line_id: l.id,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        unit_cost: l.quantity ? r4(l.net / l.quantity) : l.unit_price,
        vat_code: l.vat_code,
        category_code: l.category_code ?? null,
        posted: l.posted,
        item_id: l.item_id,
      })),
    [q.data],
  )
  if (!open) return null
  if (!q.data)
    return (
      <Dialog open={open} onClose={onClose} title="Fute në stok">
        <p className={q.error ? 'text-sm text-warn-700' : 'py-6 text-center text-muted'}>{q.error ? (q.error as Error).message : 'Duke ngarkuar…'}</p>
      </Dialog>
    )
  return <InvoiceStockDialog open={open} onClose={onClose} client={client} doc={q.data.doc} lines={lines} unitCostOk={Boolean(q.data.doc.unit_cost_ok)} />
}
