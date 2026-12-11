import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, PackagePlus, Plus, Trash2, UserPlus } from 'lucide-react'
import { Button, Dialog, Input, Select, Tabs, DecimalInput, formatDayDate } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { formatEUR } from '@/lib/money'
import type { VatCode } from '@/lib/vat'
import { categoryOptions, unitOptions } from '@/lib/atk/catalog'
import {
  computeInvoice,
  DOC_TYPE_LABELS,
  DuplicateInvoice,
  fetchAccounts,
  fetchDocs,
  fetchPartners,
  PURCHASE_CATEGORIES,
  SALE_CATEGORIES,
  saveInvoice,
  type DocCategory,
  type DocLine,
  type DocType,
  type InvoiceInput,
} from './api'
import { EMPTY_PARTNER, PartnerDialog } from './PartnersTab'
import { ItemPicker, netPrice, useCatalog } from './ItemPicker'
import { formatIban } from './banks'
import { VAT_FLAG_LABELS, type VatFlag } from './vat'
import { useHotkey } from './shortcuts'
import { useCan } from './perms'
import { isServiceLine } from './InvoiceStockDialog'
import { EXEMPT_ARTICLES, joinLegalRef, NON_VAT_NOTE, parseLegalRef, vatInvoiceProblems } from './invoiceVat'

const VAT_OPTIONS: { value: VatCode; label: string }[] = [
  { value: 'E', label: '18%' },
  { value: 'D', label: '8%' },
  { value: 'C', label: '0%' },
  { value: 'A', label: 'E liruar' },
]
const emptyLine = (code: VatCode = 'E'): DocLine => ({ description: '', unit: 'Copë', quantity: 1, unit_price: 0, discount_pct: 0, vat_code: code })
const addDays = (iso: string, days: number) => {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function newInvoice(kind: InvoiceInput['kind'], date?: string, over: Partial<InvoiceInput> = {}): InvoiceInput {
  return {
    kind,
    doc_type: 'invoice',
    category: 'goods',
    doc_date: date ?? kosovoDateISO(),
    due_date: null,
    doc_no: '',
    partner_id: null,
    description: '',
    note: '',
    export: false,
    vat_deductible: true,
    lines: kind === 'purchase' ? [] : [emptyLine()],
    net_e: 0,
    vat_e: 0,
    net_d: 0,
    vat_d: 0,
    amt_c: 0,
    amt_a: 0,
    paid_now: null,
    ...over,
  }
}

/**
 * New / edit invoice: sale, purchase or proforma; invoice, credit or debit note.
 * Amounts come from the lines (price without VAT, discount, rate) – or, mostly for supplier invoices,
 * straight from the paper: base and VAT per rate. The server recomputes everything the same way.
 */
const catKey = (clientId: string, kind: string, partnerId: string) => `acc.partnerCat.${clientId}.${kind}.${partnerId}`
function lastCategory(clientId: string, kind: string, partnerId: string): DocCategory | null {
  try {
    return (localStorage.getItem(catKey(clientId, kind, partnerId)) as DocCategory | null) ?? null
  } catch {
    return null
  }
}
function rememberCategory(clientId: string, kind: string, partnerId: string, c: DocCategory) {
  try {
    localStorage.setItem(catKey(clientId, kind, partnerId), c)
  } catch {
    /* storage unavailable */
  }
}

export function InvoiceEditor({
  clientId,
  companyVat = true,
  value,
  onClose,
  onSaved,
  focus,
}: {
  clientId: string
  /** Opened from "Puna e sotme" to fill what is missing: the supplier's NUI or the invoice number. */
  focus?: 'nui' | 'no' | null
  /** The company is registered for VAT: its sales invoices are VAT invoices; otherwise "Faturë shitjeje pa TVSH". */
  companyVat?: boolean
  value: InvoiceInput | null
  onClose: () => void
  /** stock: "Regjistro edhe hyrjen në depo" was ticked – the caller opens the stock entry of the saved invoice */
  onSaved: (id: string, docNo: string, opts?: { stock: boolean }) => void
}) {
  const qc = useQueryClient()
  const [f, setF] = useState<InvoiceInput>(() => value ?? newInvoice('sale'))
  const [mode, setMode] = useState<'lines' | 'amounts'>('lines')
  const [partnerNew, setPartnerNew] = useState(false)
  const [dupe, setDupe] = useState<string | null>(null)
  // purchase + stock in one step; null = not chosen yet (on by default for goods)
  const [toStock, setToStock] = useState<boolean | null>(null)
  const can = useCan()
  useEffect(() => {
    if (!value) return
    setToStock(null)
    setF({ ...value, lines: value.lines.length || value.kind === 'purchase' ? value.lines : [emptyLine()] })
    setMode(value.lines.length || (value.kind !== 'purchase' && !value.id) ? 'lines' : 'amounts')
    setDupe(null)
  }, [value])

  const kind = f.kind
  const purchase = kind === 'purchase'
  // a sale of a company outside VAT: no rates, no VAT – the price is the price (code A in the books)
  const noVat = !purchase && !(f.id ? (f.seller_vat ?? companyVat) : companyVat)
  const legal = parseLegalRef(f.vat_legal_ref)
  const partners = useQuery({ queryKey: ['client', clientId, 'partners'], queryFn: () => fetchPartners(clientId), enabled: Boolean(value) })
  const originals = useQuery({
    queryKey: ['client', clientId, 'originals', kind],
    queryFn: () => fetchDocs(clientId, kind, '2000-01-01', addDays(kosovoDateISO(), 366)),
    enabled: Boolean(value) && f.doc_type !== 'invoice' && kind !== 'proforma',
  })
  // the company's bank accounts: the customer pays into the one chosen here (sales and proformas)
  const accounts = useQuery({ queryKey: ['client', clientId, 'accounts'], queryFn: () => fetchAccounts(clientId), enabled: Boolean(value) && !purchase })
  const banks = (accounts.data ?? []).filter((a) => a.kind === 'bank' && (a.active || a.id === f.pay_account_id))
  useEffect(() => {
    // a new invoice takes the first bank account
    if (!f.id && f.pay_account_id === undefined && banks.length) setF((x) => ({ ...x, pay_account_id: banks[0].id }))
  }, [banks.length, f.id, f.pay_account_id]) // eslint-disable-line react-hooks/exhaustive-deps
  const partnerOptions = (partners.data ?? []).filter((p) => p.active || p.id === f.partner_id).filter((p) => (purchase ? p.role !== 'customer' : p.role !== 'supplier'))

  const calc = useMemo(() => computeInvoice(noVat ? f.lines.map((l) => ({ ...l, vat_code: 'A' as VatCode })) : f.lines, Boolean(f.export) && !noVat), [f.lines, f.export, noVat])
  const catOptions = categoryOptions()
  // the registered items (inventory and, for a linked company, the till's products) to pick on sales lines
  const catalog = useCatalog(clientId, Boolean(value) && !purchase && mode === 'lines')
  const amounts = mode === 'lines' ? calc : (() => {
    const r = { net_e: f.net_e ?? 0, vat_e: f.vat_e ?? 0, net_d: f.net_d ?? 0, vat_d: f.vat_d ?? 0, amt_c: f.amt_c ?? 0, amt_a: f.amt_a ?? 0 }
    return { ...r, discount: 0, total: Math.round((r.net_e + r.vat_e + r.net_d + r.vat_d + r.amt_c + r.amt_a) * 100) / 100 }
  })()

  const problems = !purchase && !noVat ? vatInvoiceProblems({ ...amounts, kind, export: f.export, vat_flag: f.vat_flag, vat_legal_ref: f.vat_legal_ref }) : []

  // goods lines of a purchase invoice: they can go into the warehouse together with the invoice
  const goodsLines =
    purchase && f.doc_type === 'invoice' && mode === 'lines'
      ? f.lines.filter((l) => l.description.trim() && l.quantity > 0 && !isServiceLine(l)).length
      : 0
  const canStock = goodsLines > 0 && can('inventory.edit')
  const stockOn = canStock && (toStock ?? (f.category === 'goods' || f.category === 'assets' ? !f.id : false))

  const save = useMutation({
    mutationFn: (force: boolean) => {
      const lines = mode === 'lines' ? f.lines.filter((l) => l.description.trim() || l.unit_price) : []
      if (noVat)
        return saveInvoice(clientId, {
          ...f,
          export: false,
          vat_flag: f.vat_flag && f.vat_flag !== 'none' ? 'none' : f.vat_flag,
          vat_legal_ref: f.id ? null : undefined,
          lines: lines.map((l) => ({ ...l, vat_code: 'A' as VatCode })),
          ...(mode === 'lines' ? {} : { net_e: 0, vat_e: 0, net_d: 0, vat_d: 0, amt_c: 0, amt_a: f.amt_a }),
          force,
        })
      return saveInvoice(clientId, {
        ...f,
        lines,
        ...(mode === 'lines' ? {} : { net_e: f.net_e, vat_e: f.vat_e, net_d: f.net_d, vat_d: f.vat_d, amt_c: f.amt_c, amt_a: f.amt_a }),
        force,
      })
    },
    onSuccess: (r) => {
      if (f.partner_id) rememberCategory(clientId, kind, f.partner_id, f.category)
      void qc.invalidateQueries({ queryKey: ['client', clientId] })
      void qc.invalidateQueries({ queryKey: ['acc-today'] })
      onSaved(r.id, r.doc_no, { stock: stockOn })
    },
    onError: (e) => {
      if (e instanceof DuplicateInvoice) setDupe(e.message)
    },
  })

  // Ctrl+Enter (⌘+Enter) saves from any field of the form
  const open = Boolean(value)
  useHotkey('ctrl+enter', () => !save.isPending && save.mutate(false), open)

  const setLine = (i: number, patch: Partial<DocLine>) => setF({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const amountField = (k: 'net_e' | 'vat_e' | 'net_d' | 'vat_d' | 'amt_c' | 'amt_a', label: string, vatOf?: { key: 'vat_e' | 'vat_d'; rate: number }) => (
    <DecimalInput
      label={label}
      decimals={2}
      value={f[k]}
      onValue={(v) => {
        setF({ ...f, [k]: v, ...(vatOf ? { [vatOf.key]: Math.round(v * vatOf.rate * 100) / 100 } : {}) })
      }}
    />
  )

  const title =
    (f.id ? 'Ndrysho ' : '') +
    (kind === 'proforma' ? (noVat ? 'Proformë pa TVSH' : 'Proformë') : f.doc_type !== 'invoice' ? DOC_TYPE_LABELS[f.doc_type] : purchase ? 'Faturë blerjeje / shpenzim' : noVat ? 'Faturë shitjeje pa TVSH' : 'Faturë tatimore (me TVSH)')

  return (
    <>
      <Dialog
        open={Boolean(value)}
        onClose={onClose}
        title={title}
        subtitle={f.id ? f.doc_no ?? undefined : purchase ? 'Nga fatura e furnitorit' : noVat ? `${NON_VAT_NOTE} Numri jepet vetë kur ruhet.` : 'Numri jepet vetë kur ruhet (mund ta shkruash edhe ti)'}
        width="md:max-w-[1040px]"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <div className="text-[15px]">
                Totali <span className="text-[22px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(f.doc_type === 'credit_note' ? -amounts.total : amounts.total)}</span>
              </div>
              {canStock && (
                <label className="flex min-h-[44px] items-center gap-2 text-[14px] font-medium" title="Pas ruajtjes hapet hyrja në depo: çdo rresht lidhet me një artikull ekzistues ose krijon një të ri; shërbimet mbeten jashtë">
                  <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={stockOn} onChange={(e) => setToStock(e.target.checked)} />
                  <PackagePlus className="h-4 w-4 text-brand-600" /> Regjistro edhe hyrjen në depo
                  <span className="text-muted">({goodsLines} {goodsLines === 1 ? 'artikull' : 'artikuj'})</span>
                </label>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                Anulo
              </Button>
              <Button loading={save.isPending && !dupe} onClick={() => save.mutate(false)} title="Ruaj (Ctrl+Enter)">
                {stockOn ? 'Ruaj dhe vazhdo te depoja' : 'Ruaj'} <kbd className="hidden text-[11px] font-normal opacity-70 md:inline">Ctrl ↵</kbd>
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {focus && (
            <p className="rounded-ctl bg-amber-100 px-3 py-2 text-[14px] text-amber-700">
              {focus === 'nui' ? 'Faturës i mungon NUI i furnitorit (9 shifra). Plotësoje dhe ruaj – kontrolli përditësohet vetë.' : 'Faturës i mungon numri i faturës së furnitorit. Plotësoje dhe ruaj – kontrolli përditësohet vetë.'}
            </p>
          )}
          {/* --- header --- */}
          <div className="grid gap-3 md:grid-cols-4">
            {kind !== 'proforma' && !f.id && (
              <Select
                label="Lloji"
                value={f.doc_type}
                onChange={(e) => setF({ ...f, doc_type: e.target.value as DocType, ref_doc_id: null, paid_now: null })}
                options={(Object.keys(DOC_TYPE_LABELS) as DocType[]).map((t) => ({ value: t, label: DOC_TYPE_LABELS[t] }))}
              />
            )}
            <Input label="Data" type="date" value={f.doc_date} onChange={(e) => setF({ ...f, doc_date: e.target.value })} />
            <div>
              <Input
                label="Afati i pagesës"
                type="date"
                value={f.due_date ?? ''}
                min={f.doc_date}
                onChange={(e) => setF({ ...f, due_date: e.target.value || null })}
              />
              <div className="mt-1 flex gap-1">
                {[0, 15, 30, 60].map((d) => (
                  <button key={d} type="button" onClick={() => setF({ ...f, due_date: d ? addDays(f.doc_date, d) : null })} className="rounded-md bg-bg px-2 py-0.5 text-xs text-muted hover:bg-brand-100 hover:text-brand-600">
                    {d ? `+${d} ditë` : 'pa afat'}
                  </button>
                ))}
              </div>
            </div>
            <Input label={purchase ? 'Nr. i faturës (furnitorit)' : 'Numri'} value={f.doc_no ?? ''} autoFocus={focus === 'no'} placeholder={purchase ? '' : 'automatik'} onChange={(e) => setF({ ...f, doc_no: e.target.value })} />
          </div>

          {!purchase && !noVat && (
            <div className="grid gap-3 md:grid-cols-4">
              <Select
                label="Data e furnizimit"
                value={f.supply_date ? f.supply_kind ?? 'supply' : 'same'}
                onChange={(e) => {
                  const k = e.target.value
                  setF({ ...f, supply_kind: k === 'same' ? null : (k as 'supply' | 'advance'), supply_date: k === 'same' ? null : f.supply_date || f.doc_date })
                }}
                options={[
                  { value: 'same', label: 'E njëjtë me datën e lëshimit' },
                  { value: 'supply', label: 'Furnizimi u bë më…' },
                  { value: 'advance', label: 'Paradhënia u pranua më…' },
                ]}
              />
              {f.supply_date && <Input label={f.supply_kind === 'advance' ? 'Data e paradhënies' : 'Data e furnizimit'} type="date" value={f.supply_date} onChange={(e) => setF({ ...f, supply_date: e.target.value || null })} />}
            </div>
          )}

          {f.doc_type !== 'invoice' && (
            <Select
              label="Fatura origjinale që korrigjohet"
              value={f.ref_doc_id ?? ''}
              onChange={(e) => {
                const o = originals.data?.find((d) => d.id === e.target.value)
                setF({ ...f, ref_doc_id: e.target.value || null, partner_id: o?.partner_id ?? f.partner_id, partner_name: o?.partner_name, partner_nui: o?.partner_nui })
              }}
              options={[
                { value: '', label: originals.isLoading ? 'Duke ngarkuar…' : 'Zgjidh faturën' },
                ...(originals.data ?? []).filter((d) => d.doc_type === 'invoice').map((d) => ({ value: d.id, label: `${d.doc_no ?? '—'} · ${formatDayDate(d.doc_date)} · ${d.partner_name ?? ''} · ${formatEUR(d.total)}` })),
              ]}
            />
          )}

          <div className="grid gap-3 md:grid-cols-4">
            <div className="md:col-span-2">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Select
                    label={purchase ? 'Furnitori' : 'Blerësi'}
                    value={f.partner_id ?? ''}
                    onChange={(e) => {
                      const pid = e.target.value || null
                      // a new document takes the category last used with this partner (remembered on this device)
                      const last = !f.id && pid ? lastCategory(clientId, kind, pid) : null
                      setF({ ...f, partner_id: pid, ...(last ? { category: last } : {}) })
                    }}
                    options={[{ value: '', label: '— pa partner të regjistruar —' }, ...partnerOptions.map((p) => ({ value: p.id, label: p.name + (p.nui ? ` · ${p.nui}` : '') }))]}
                  />
                </div>
                <Button variant="secondary" className="h-[46px]" title="Partner i ri" onClick={() => setPartnerNew(true)}>
                  <UserPlus className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {!f.partner_id ? (
              <>
                <Input label="Emri (pa regjistruar)" value={f.partner_name ?? ''} onChange={(e) => setF({ ...f, partner_name: e.target.value })} />
                <Input
                  label="NUI"
                  inputMode="numeric"
                  maxLength={9}
                  autoFocus={focus === 'nui'}
                  value={f.partner_nui ?? ''}
                  onChange={(e) => setF({ ...f, partner_nui: e.target.value.replace(/\D/g, '') })}
                  error={f.partner_nui && f.partner_nui.length !== 9 ? `${f.partner_nui.length} nga 9 shifra – ATK e kërkon të plotë` : null}
                />
              </>
            ) : (
              <>
                {(purchase || focus === 'nui') && !partnerOptions.find((p) => p.id === f.partner_id)?.nui && (
                  <Input
                    label="NUI (partneri nuk e ka)"
                    inputMode="numeric"
                    maxLength={9}
                    autoFocus={focus === 'nui'}
                    value={f.partner_nui ?? ''}
                    onChange={(e) => setF({ ...f, partner_nui: e.target.value.replace(/\D/g, '') })}
                    error={f.partner_nui && f.partner_nui.length !== 9 ? `${f.partner_nui.length} nga 9 shifra – ATK e kërkon të plotë` : null}
                  />
                )}
                <Select
                  label="Kategoria"
                  value={f.category}
                  onChange={(e) => setF({ ...f, category: e.target.value as DocCategory })}
                  options={(purchase ? PURCHASE_CATEGORIES : SALE_CATEGORIES).map((c) => ({ value: c.value, label: c.label }))}
                />
              </>
            )}
            {!f.partner_id && (
              <div className="md:col-span-2">
                <Select
                  label="Kategoria"
                  value={f.category}
                  onChange={(e) => setF({ ...f, category: e.target.value as DocCategory })}
                  options={(purchase ? PURCHASE_CATEGORIES : SALE_CATEGORIES).map((c) => ({ value: c.value, label: c.label }))}
                />
              </div>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <Select
              label="Kategoria sipas ATK-së"
              value={f.atk_category ?? ''}
              onChange={(e) => setF({ ...f, atk_category: e.target.value || null })}
              options={[{ value: '', label: '— pa kategori —' }, ...catOptions]}
            />
          </div>

          {/* --- amounts --- */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs
              value={mode}
              onChange={(m) => setMode(m)}
              options={[
                { value: 'lines', label: 'Me artikuj' },
                { value: 'amounts', label: 'Shumat sipas normave' },
              ]}
            />
            <div className="flex flex-wrap gap-4 text-[15px]">
              {!purchase && !noVat && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={Boolean(f.export)} onChange={(e) => setF({ ...f, export: e.target.checked })} />
                  Eksport (0%)
                </label>
              )}
              {purchase && (
                <label className="flex items-center gap-2" title="TVSH-ja e pazbritshme shkon në shpenzim, jo në TVSH-në e zbritshme">
                  <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.vat_deductible !== false} onChange={(e) => setF({ ...f, vat_deductible: e.target.checked })} />
                  TVSH e zbritshme
                </label>
              )}
            </div>
          </div>

          {mode === 'lines' ? (
            <div className="overflow-x-auto rounded-card border border-line">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="bg-[#F9FAFB] text-left text-muted">
                  <tr>
                    <th className="px-3 py-2">Përshkrimi</th>
                    <th className="w-[110px] px-2">Njësia</th>
                    <th className="w-[90px] px-2 text-right">Sasia</th>
                    <th className="w-[120px] px-2 text-right">{noVat ? 'Çmimi' : 'Çmimi pa TVSH'}</th>
                    <th className="w-[80px] px-2 text-right">Zbritje %</th>
                    {!noVat && <th className="w-[110px] px-2">TVSH</th>}
                    <th className="w-[110px] px-2 text-right">Vlera</th>
                    <th className="w-[44px]" />
                  </tr>
                </thead>
                <tbody>
                  {f.lines.map((l, i) => (
                    <tr key={i} className="border-t border-line">
                      <td className="px-2 py-1.5">
                        {purchase ? (
                          <input className="h-10 w-full rounded-lg border border-field px-2.5" value={l.description} placeholder="Produkti ose shërbimi" onChange={(e) => setLine(i, { description: e.target.value })} />
                        ) : (
                          <ItemPicker
                            value={l.description}
                            catalog={catalog}
                            onText={(v) => setLine(i, { description: v })}
                            onPick={(c) =>
                              setLine(i, {
                                description: c.name,
                                unit: c.unit,
                                unit_price: netPrice(c, noVat),
                                ...(noVat || f.export ? {} : { vat_code: c.vat_code }),
                              })
                            }
                          />
                        )}
                        <select
                          aria-label="Kategoria ATK e rreshtit"
                          className="mt-1 h-8 w-full rounded-lg border border-field bg-white px-2 text-xs text-muted"
                          value={l.category_code ?? ''}
                          onChange={(e) => setLine(i, { category_code: e.target.value || null })}
                        >
                          <option value="">Kategoria ATK: si e dokumentit</option>
                          {catOptions.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1">
                        <select className="h-10 w-full rounded-lg border border-field bg-white px-1" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })}>
                          {[...unitOptions(), ...(l.unit && !unitOptions().includes(l.unit) ? [l.unit] : [])].map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1">
                        <DecimalInput bare className="h-10 w-full rounded-lg border border-field px-2 text-right" value={l.quantity} onValue={(v) => setLine(i, { quantity: v })} />
                      </td>
                      <td className="px-1">
                        <DecimalInput bare className="h-10 w-full rounded-lg border border-field px-2 text-right" decimals={2} value={l.unit_price} onValue={(v) => setLine(i, { unit_price: v })} />
                      </td>
                      <td className="px-1">
                        <DecimalInput bare className="h-10 w-full rounded-lg border border-field px-2 text-right" allowNegative={false} value={l.discount_pct} onValue={(v) => setLine(i, { discount_pct: Math.min(100, v) })} />
                      </td>
                      {!noVat && (
                        <td className="px-1">
                          <select className="h-10 w-full rounded-lg border border-field bg-white px-2" value={f.export ? 'C' : l.vat_code} disabled={Boolean(f.export)} onChange={(e) => setLine(i, { vat_code: e.target.value as VatCode })}>
                            {VAT_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                      <td className="px-2 text-right tabular-nums">{formatEUR(calc.nets[i] ?? 0)}</td>
                      <td className="px-1 text-right">
                        <button type="button" aria-label="Hiq rreshtin" onClick={() => setF({ ...f, lines: f.lines.filter((_, j) => j !== i) })} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-warn-100 hover:text-warn-700">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="border-t border-line p-2">
                <Button variant="ghost" size="sm" onClick={() => setF({ ...f, lines: [...f.lines, emptyLine(noVat ? 'A' : f.lines[f.lines.length - 1]?.vat_code ?? 'E')] })}>
                  <Plus className="h-4 w-4" /> Shto rresht
                </Button>
              </div>
            </div>
          ) : noVat ? (
            <div className="grid gap-3 md:grid-cols-3">{amountField('amt_a', 'Shuma e faturës')}</div>
          ) : (
            <div className="grid gap-3 md:grid-cols-3">
              {amountField('net_e', 'Baza 18%', { key: 'vat_e', rate: 0.18 })}
              {amountField('vat_e', 'TVSH 18%')}
              <div className="hidden md:block" />
              {amountField('net_d', 'Baza 8%', { key: 'vat_d', rate: 0.08 })}
              {amountField('vat_d', 'TVSH 8%')}
              <div className="hidden md:block" />
              {amountField('amt_c', '0% (eksport, të tjera)')}
              {amountField('amt_a', 'E liruar')}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-[1fr_320px]">
            <div className="flex flex-col gap-3">
              <Input label="Përshkrimi" value={f.description ?? ''} onChange={(e) => setF({ ...f, description: e.target.value })} />
              <Input label="Shënim në faturë" value={f.note ?? ''} placeholder="p.sh. kushtet e pagesës" onChange={(e) => setF({ ...f, note: e.target.value })} />
              {!purchase && !noVat && (amounts.amt_a > 0 || amounts.amt_c > 0 || f.export) && f.vat_flag !== 'reverse_charge' && (
                <div className="grid gap-3 md:grid-cols-[1fr_120px]">
                  <Select
                    label="Baza ligjore e lirimit (del në faturë)"
                    value={legal.article}
                    onChange={(e) => setF({ ...f, vat_legal_ref: joinLegalRef(e.target.value, legal.paragraph) })}
                    options={[{ value: '', label: f.export ? 'Neni 31 – eksporti (vetë)' : '— zgjidh nenin e Ligjit 05/L-037 —' }, ...EXEMPT_ARTICLES.map((a) => ({ value: a.value, label: a.label }))]}
                  />
                  <Input
                    label="Nënparagrafi"
                    placeholder="p.sh. 1.8"
                    value={legal.paragraph}
                    disabled={!legal.article}
                    onChange={(e) => setF({ ...f, vat_legal_ref: joinLegalRef(legal.article, e.target.value) })}
                  />
                </div>
              )}
              {kind !== 'proforma' && !noVat && (
                <Select
                  label="Lloji për TVSH (formulari i ATK-së)"
                  value={f.vat_flag ?? 'none'}
                  onChange={(e) => setF({ ...f, vat_flag: e.target.value as VatFlag })}
                  options={(Object.keys(VAT_FLAG_LABELS) as VatFlag[])
                    .filter((k) => (purchase ? ['none', 'reverse_charge', 'import', 'farmer'] : ['none', 'service_abroad', 'reverse_charge', 'exempt_credit']).includes(k))
                    .map((k) => ({ value: k, label: VAT_FLAG_LABELS[k] }))}
                />
              )}
              {!purchase && (
                <Select
                  label="Llogaria bankare për pagesë (del në faturë)"
                  value={f.pay_account_id ?? ''}
                  onChange={(e) => setF({ ...f, pay_account_id: e.target.value || null })}
                  options={[
                    { value: '', label: banks.length ? 'Pa llogari bankare në faturë' : 'Shto llogari te “Arka dhe banka”' },
                    ...banks.map((a) => ({ value: a.id, label: [a.bank_name?.trim() || a.name, a.iban && formatIban(a.iban)].filter(Boolean).join(' · ') })),
                  ]}
                />
              )}
              {!f.id && kind !== 'proforma' && f.doc_type !== 'credit_note' && (
                <Select
                  label="Pagesa"
                  value={f.paid_now?.method ?? ''}
                  onChange={(e) => setF({ ...f, paid_now: e.target.value ? { method: e.target.value as 'cash' | 'bank' } : null })}
                  options={[
                    { value: '', label: 'E papaguar (me afat)' },
                    { value: 'cash', label: 'E paguar me kesh' },
                    { value: 'bank', label: 'E paguar me bankë' },
                  ]}
                />
              )}
            </div>
            <div className="rounded-card bg-[#F7F8FA] p-4 text-[15px]">
              {[
                ['Baza 18%', amounts.net_e],
                ['TVSH 18%', amounts.vat_e],
                ['Baza 8%', amounts.net_d],
                ['TVSH 8%', amounts.vat_d],
                ['0%', amounts.amt_c],
                ['E liruar', amounts.amt_a],
              ]
                .filter(([, v]) => v && !noVat)
                .map(([l, v]) => (
                  <div key={l as string} className="flex justify-between py-0.5">
                    <span className="text-muted">{l}</span>
                    <span className="tabular-nums">{formatEUR(v as number)}</span>
                  </div>
                ))}
              {amounts.discount > 0 && (
                <div className="flex justify-between py-0.5 text-muted">
                  <span>Zbritja</span>
                  <span className="tabular-nums">−{formatEUR(amounts.discount)}</span>
                </div>
              )}
              {purchase && f.vat_deductible === false && <div className="py-1 text-xs text-amber-700">TVSH-ja nuk zbritet: hyn në shpenzim.</div>}
              <div className="mt-2 flex justify-between border-t border-line pt-2 font-semibold">
                <span>Totali</span>
                <span className="tabular-nums">{formatEUR(amounts.total)}</span>
              </div>
            </div>
          </div>

          {problems.map((p) => (
            <div key={p} className="flex items-center gap-2 rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {p}
            </div>
          ))}
          {noVat && (
            <p className="rounded-ctl bg-bg px-4 py-3 text-sm text-muted">
              {NON_VAT_NOTE} Fatura del pa numër TVSH-je, pa norma dhe pa TVSH; në fund shënohet totali për pagesë.
            </p>
          )}

          {dupe && (
            <div className="flex flex-wrap items-center gap-3 rounded-ctl bg-amber-100 px-4 py-3 text-amber-700">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span className="flex-1">{dupe}. E ruaj sidoqoftë?</span>
              <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate(true)}>
                Ruaje sidoqoftë
              </Button>
            </div>
          )}
          {save.error && !(save.error instanceof DuplicateInvoice) && <p className="rounded-ctl bg-warn-100 px-4 py-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
        </div>
      </Dialog>

      <PartnerDialog
        clientId={clientId}
        value={partnerNew ? { ...EMPTY_PARTNER, role: purchase ? 'supplier' : 'customer', name: f.partner_name ?? '', nui: f.partner_nui ?? '' } : null}
        onClose={() => setPartnerNew(false)}
        onSaved={(id) => {
          setPartnerNew(false)
          void qc.invalidateQueries({ queryKey: ['client', clientId, 'partners'] }).then(() => setF((cur) => ({ ...cur, partner_id: id })))
        }}
      />
    </>
  )
}
