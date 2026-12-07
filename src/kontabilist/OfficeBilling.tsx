import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpen, ChevronLeft, ChevronRight, FileSpreadsheet, Landmark, Mail, Plus, Printer, Receipt, Trash2, X } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, Toggle } from '@/components/ui'
import { parseDecimal } from '@/lib/decimal'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { addMonths, formatDay, monthName, monthStart } from '@/features/accounting/api'
import { addDays } from '@/features/reports/api'
import { fetchClients } from './api'
import {
  addOfficePayment,
  cancelOfficeInvoice,
  deleteOfficePayment,
  fetchBillingPreview,
  fetchOfficeInvoices,
  fetchOfficeProfile,
  issueBilling,
  saveOfficeInvoice,
  saveOfficeSettings,
  type BillingResult,
  type OfficeInvoice,
  type OfficeProfile,
} from './work'
import { downloadSheets } from './xls'
import { sendNotify } from './notify'

export const useClientOptions = (enabled = true) =>
  useQuery({ queryKey: ['acc-clients-min'], queryFn: () => fetchClients(monthStart()), enabled, staleTime: 60_000 })

export const INV_STATUS: Record<OfficeInvoice['status'], { label: string; tone: 'amber' | 'success' | 'neutral' }> = {
  open: { label: 'E papaguar', tone: 'amber' },
  paid: { label: 'E paguar', tone: 'success' },
  cancelled: { label: 'E anuluar', tone: 'neutral' },
}

const VAT_OPTIONS = [
  { value: '0', label: 'Pa TVSH (0%)' },
  { value: '18', label: '18%' },
  { value: '8', label: '8%' },
]

/** ‹ Dhjetor 2026 › */
export function MonthSwitch({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="flex items-center overflow-hidden rounded-ctl border border-line bg-white">
      <button type="button" aria-label="Muaji i kaluar" className="flex h-10 w-10 items-center justify-center hover:bg-bg" onClick={() => onChange(addMonths(month, -1))}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="min-w-[140px] px-2 text-center font-semibold">{monthName(month)}</span>
      <button type="button" aria-label="Muaji tjetër" className="flex h-10 w-10 items-center justify-center hover:bg-bg" onClick={() => onChange(addMonths(month, 1))}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

export function resultText(r: BillingResult): string {
  const parts = [r.issued ? `U lëshuan ${r.issued} fatura${r.invoices.length ? ` (${r.invoices.map((i) => i.inv_no).join(', ')})` : ''}.` : 'Asnjë faturë e re.']
  for (const s of r.skipped) parts.push(`${s.client_name}: ${s.reason}`)
  return parts.join(' ')
}

/**
 * Faturimi: what the contracts and the approved work give for the month (issued with one click for many clients, or by
 * themselves on the billing date), then the invoices issued, their payments (also from the bank statement) and print.
 */
export function BillingPanel({
  month,
  onMonth,
  clientId,
  onClient,
  companyId,
}: {
  month: string
  onMonth: (m: string) => void
  clientId: string | null
  onClient: (id: string | null) => void
  companyId: string | null
}) {
  const qc = useQueryClient()
  const from = month
  const to = addDays(addMonths(month, 1), -1)
  const invs = useQuery({ queryKey: ['acc-office-invoices', month], queryFn: () => fetchOfficeInvoices(from, to) })
  const preview = useQuery({ queryKey: ['acc-office-billing', month], queryFn: () => fetchBillingPreview(month) })
  const profile = useQuery({ queryKey: ['acc-office-profile'], queryFn: fetchOfficeProfile, staleTime: 5 * 60_000 })
  const [newInv, setNewInv] = useState(false)
  const [pay, setPay] = useState<OfficeInvoice | null>(null)
  const [printing, setPrinting] = useState<OfficeInvoice[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const refresh = () => {
    for (const k of ['acc-office-invoices', 'acc-office-billing', 'acc-office-overview', 'acc-office-work', 'acc-contracts', 'acc-work-summary', 'acc-client-contract'])
      void qc.invalidateQueries({ queryKey: [k] })
  }
  const toBill = useMemo(() => (preview.data ?? []).filter((r) => r.total > 0), [preview.data])
  // the clients whose billing date has come are chosen at first
  useEffect(() => {
    setPicked(new Set(toBill.filter((r) => r.due).map((r) => r.client_id)))
  }, [toBill])
  const issue = useMutation({
    mutationFn: () => issueBilling(month, [...picked]),
    onSuccess: (r) => (setMsg(resultText(r)), refresh()),
    onError: (e) => setMsg((e as Error).message),
  })
  const auto = useMutation({
    mutationFn: (on: boolean) => saveOfficeSettings({ auto_billing: on }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['acc-office-profile'] })
      void qc.invalidateQueries({ queryKey: ['acc-office-overview'] })
    },
    onError: (e) => setMsg((e as Error).message),
  })
  const cancel = useMutation({ mutationFn: cancelOfficeInvoice, onSuccess: refresh, onError: (e) => setMsg((e as Error).message) })
  useEffect(() => {
    if (!printing) return
    const t = setTimeout(() => {
      window.print()
      setPrinting(null)
    }, 80)
    return () => clearTimeout(t)
  }, [printing])

  const list = (invs.data ?? []).filter((i) => !clientId || i.client_id === clientId)
  const live = list.filter((i) => i.status !== 'cancelled')
  const t = live.reduce((a, i) => ({ total: a.total + i.total, paid: a.paid + i.paid }), { total: 0, paid: 0 })
  const pickedTotal = toBill.filter((r) => picked.has(r.client_id)).reduce((a, r) => a + r.total, 0)
  const filterName = clientId ? ((invs.data ?? []).find((i) => i.client_id === clientId)?.client_name ?? toBill.find((r) => r.client_id === clientId)?.client_name ?? 'klienti') : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MonthSwitch month={month} onChange={onMonth} />
          {clientId && (
            <button type="button" onClick={() => onClient(null)} className="flex h-10 items-center gap-1.5 rounded-full border border-brand-600 bg-brand-100 px-3 text-sm font-semibold text-brand-600">
              {filterName} <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setNewInv(true)}>
            <Plus className="h-4 w-4" /> Faturë tjetër
          </Button>
          <Button variant="secondary" disabled={!live.length} onClick={() => setPrinting(live)}>
            <Printer className="h-4 w-4" /> Printo të gjitha
          </Button>
          <Button
            variant="secondary"
            disabled={!list.length}
            onClick={() =>
              void downloadSheets(`faturat-e-zyres-${month.slice(0, 7)}.xlsx`, [
                {
                  name: 'Faturat',
                  columns: ['Nr.', 'Data', 'Klienti', 'NUI', 'Përshkrimi', 'Pa TVSH', 'TVSH', 'Totali', 'Paguar', 'Mbetet', 'Statusi'],
                  rows: list.map((i) => [i.inv_no, formatDay(i.issue_date), i.client_name, i.client_nui ?? '', i.description, i.net, i.vat, i.total, i.paid, i.status === 'open' ? i.total - i.paid : 0, INV_STATUS[i.status].label]),
                },
              ])
            }
          >
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </Button>
        </div>
      </div>
      {msg && (
        <p className="flex items-start justify-between gap-3 rounded-ctl bg-brand-100 px-4 py-3 text-sm text-brand-600">
          <span>{msg}</span>
          <button type="button" aria-label="Mbyll" onClick={() => setMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </p>
      )}
      {!profile.data?.nui && profile.data && (
        <p className="rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">Plotëso NUI-në, adresën dhe IBAN-in e zyrës te Zyra dhe ekipi, që të dalin në fatura.</p>
      )}

      {/* What the month gives to bill */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Për t’u faturuar – {monthName(month)}</h2>
            <p className="text-sm text-muted">Tarifa e kontratave aktive dhe punët shtesë të miratuara. Çdo muaj i kontratës dhe çdo punë faturohet vetëm një herë.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Toggle checked={Boolean(profile.data?.auto_billing)} disabled={auto.isPending || !profile.data} onChange={(v) => auto.mutate(v)} label="Faturimi automatik" />
            <span>
              <b>Automatik</b> – lëshohen vetë në datën e faturimit
            </span>
          </label>
        </div>
        {preview.isLoading ? (
          <p className="py-6 text-center text-muted">Duke ngarkuar…</p>
        ) : preview.error ? (
          <p className="p-5 text-sm text-warn-700">{(preview.error as Error).message}</p>
        ) : toBill.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted">
            Asnjë faturë nuk pret për këtë muaj.{' '}
            {(preview.data ?? []).some((r) => r.billed_inv) && 'Kontratat aktive janë faturuar.'}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {toBill.map((r) => (
                <li key={r.client_id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                  <input
                    type="checkbox"
                    aria-label={`Zgjidh ${r.client_name}`}
                    className="mt-1 h-5 w-5 accent-brand-600"
                    checked={picked.has(r.client_id)}
                    onChange={(e) => {
                      const next = new Set(picked)
                      if (e.target.checked) next.add(r.client_id)
                      else next.delete(r.client_id)
                      setPicked(next)
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{r.client_name}</div>
                    <div className="text-xs text-muted">
                      {r.fee > 0 && `Tarifa e kontratës ${formatEUR(r.fee)}${r.vat_rate ? ` (TVSH ${r.vat_rate}%)` : ''}`}
                      {r.billed_inv && `Tarifa e muajit është në faturën ${r.billed_inv}`}
                      {r.works.length > 0 && ` · ${r.works.length} punë shtesë: ${r.works.map((w) => `${w.service} ${formatEUR(w.total)}`).join(', ')}`}
                    </div>
                  </div>
                  <Badge tone={r.due ? 'info' : 'neutral'}>{r.due ? `Data e faturimit: ${formatDay(r.bill_date)}` : `Faturohet më ${formatDay(r.bill_date)}`}</Badge>
                  <div className="w-[90px] text-right font-semibold tabular-nums">{formatEUR(r.total)}</div>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-bg px-5 py-3">
              <div className="flex gap-3 text-sm">
                <button type="button" className="font-semibold text-brand-600" onClick={() => setPicked(new Set(toBill.map((r) => r.client_id)))}>
                  Zgjidh të gjitha
                </button>
                <button type="button" className="text-muted" onClick={() => setPicked(new Set())}>
                  Hiq zgjedhjen
                </button>
              </div>
              <Button loading={issue.isPending} disabled={picked.size === 0} onClick={() => issue.mutate()}>
                <Receipt className="h-4 w-4" /> Lësho {picked.size} fatura · {formatEUR(pickedTotal)}
              </Button>
            </div>
          </>
        )}
      </Card>

      <div className="grid grid-cols-3 gap-3">
        {[
          ['Faturuar', t.total],
          ['Paguar', t.paid],
          ['Pa paguar', t.total - t.paid],
        ].map(([l, v]) => (
          <Card key={l as string} className="p-4">
            <div className="text-sm text-muted">{l}</div>
            <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(v as number)}</div>
          </Card>
        ))}
      </div>
      <Card className="overflow-hidden">
        {invs.isLoading ? (
          <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
        ) : invs.error ? (
          <p className="p-5 text-sm text-warn-700">{(invs.error as Error).message}</p>
        ) : list.length === 0 ? (
          <EmptyState icon={<Receipt className="h-6 w-6" />} title="Asnjë faturë e lëshuar këtë muaj" text="Lësho faturat nga lista sipër, ose krijo një “Faturë tjetër”." />
        ) : (
          <ul className="divide-y divide-line">
            {list.map((i) => (
              <li key={i.id} className={cn('flex flex-wrap items-center gap-3 px-5 py-3', i.status === 'cancelled' && 'opacity-60')}>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {i.client_name} <span className="font-normal text-muted">· {i.inv_no}</span>
                  </div>
                  <div className="truncate text-xs text-muted">
                    {formatDay(i.issue_date)} · {i.description}
                    {i.due_date && ` · afati ${formatDay(i.due_date)}`}
                    {i.payments.length > 0 && ` · paguar ${i.payments.map((p) => `${formatEUR(p.amount)} më ${formatDay(p.pay_date)}${p.bank ? ' (ekstrakti)' : ''}`).join(', ')}`}
                    {i.credit_no && ` · anuluar me faturën kreditore ${i.credit_no}`}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-semibold tabular-nums">{formatEUR(i.total)}</div>
                  {i.status === 'open' && i.paid > 0 && <div className="text-xs font-semibold text-amber-700">pjesërisht · mbetet {formatEUR(i.total - i.paid)}</div>}
                </div>
                <Badge tone={INV_STATUS[i.status].tone}>{INV_STATUS[i.status].label}</Badge>
                <div className="flex gap-1">
                  {i.status === 'open' && (
                    <Button size="sm" onClick={() => setPay(i)}>
                      Pagesë
                    </Button>
                  )}
                  {i.doc_id && companyId && (
                    <Link
                      to={`/klient/${companyId}/shitjet`}
                      title={`Në Librin e shitjes së zyrës${i.doc_no ? ` (${i.doc_no})` : ''}`}
                      aria-label="Te Libri i shitjes"
                      className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-brand-600"
                    >
                      <BookOpen className="h-4 w-4" />
                    </Link>
                  )}
                  {i.status === 'open' && i.client_id && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label="Dërgo me email"
                      title="Dërgo faturën me email te klienti"
                      onClick={() =>
                        void sendNotify('invoice', i.id).then(
                          (r) => setMsg(r.skipped ?? `Fatura ${i.inv_no} u dërgua te ${r.to?.join(', ')}.`),
                          (e: Error) => setMsg(e.message),
                        )
                      }
                    >
                      <Mail className="h-4 w-4" />
                    </Button>
                  )}
                  {i.status !== 'cancelled' && (
                    <Button size="sm" variant="secondary" aria-label="Printo" onClick={() => setPrinting([i])}>
                      <Printer className="h-4 w-4" />
                    </Button>
                  )}
                  {i.status === 'open' && i.paid === 0 && (
                    <button
                      type="button"
                      aria-label="Anulo"
                      title="Anulo faturën (në libra regjistrohet faturë kreditore)"
                      onClick={() => confirm(`Ta anuloj faturën ${i.inv_no}? Në librat e zyrës regjistrohet faturë kreditore; punët dhe muaji i kontratës mund të faturohen përsëri.`) && cancel.mutate(i.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {companyId && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Landmark className="h-4 w-4" /> Pagesat nga banka: importo ekstraktin te{' '}
          <Link className="font-semibold text-brand-600" to={`/klient/${companyId}/banka`}>
            Librat e zyrës → Arka dhe banka
          </Link>
          ; pagesat e qarta lidhen vetë me faturat, të paqartat mbeten për kontroll.
        </p>
      )}
      <NewInvoiceDialog open={newInv} onClose={() => setNewInv(false)} onSaved={refresh} />
      <PaymentDialog inv={pay} onClose={() => setPay(null)} onSaved={refresh} />
      {printing && profile.data && createPortal(<OfficeInvoicePrint invoices={printing} office={profile.data} />, document.body)}
    </div>
  )
}

interface LineDraft {
  description: string
  quantity: string
  price: string
  vat_rate: number
}
const emptyLine = (): LineDraft => ({ description: '', quantity: '1', price: '', vat_rate: 0 })

function NewInvoiceDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ client_id: '', issue_date: kosovoDateISO(), due_date: addDays(kosovoDateISO(), 15), note: '' })
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()])
  const clients = useClientOptions(open)
  useEffect(() => {
    if (!open) return
    setF({ client_id: '', issue_date: kosovoDateISO(), due_date: addDays(kosovoDateISO(), 15), note: '' })
    setLines([emptyLine()])
  }, [open])
  const parsed = lines
    .map((l) => ({ kind: 'other' as const, description: l.description.trim(), quantity: parseDecimal(l.quantity) || 0, unit_price: parseDecimal(l.price) || 0, vat_rate: l.vat_rate }))
    .filter((l) => l.description && l.quantity > 0)
  const total = parsed.reduce((a, l) => a + Math.round(l.quantity * l.unit_price * 100) / 100, 0)
  const save = useMutation({
    mutationFn: () => saveOfficeInvoice({ client_id: f.client_id, issue_date: f.issue_date, due_date: f.due_date || null, note: f.note || undefined, lines: parsed }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const setLine = (k: number, patch: Partial<LineDraft>) => setLines(lines.map((l, i) => (i === k ? { ...l, ...patch } : l)))
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Faturë për klientin"
      subtitle="p.sh. deklarata vjetore, regjistrimi i biznesit, shërbim i veçantë – çmimet me TVSH"
      width="md:max-w-[760px]"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold tabular-nums">Totali {formatEUR(total)}</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Anulo
            </Button>
            <Button loading={save.isPending} disabled={!f.client_id || total <= 0} onClick={() => save.mutate()}>
              Lësho faturën
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <Select label="Klienti" value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })} options={[{ value: '', label: 'Zgjidh klientin' }, ...(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        </div>
        <Input label="Data" type="date" value={f.issue_date} onChange={(e) => setF({ ...f, issue_date: e.target.value })} />
        <Input label="Afati i pagesës" type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
        <Input label="Shënim" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </div>
      <div className="mt-4 flex flex-col gap-2">
        {lines.map((l, k) => (
          <div key={k} className="grid grid-cols-[1fr_70px_100px_110px_36px] items-end gap-2">
            <Input label={k === 0 ? 'Përshkrimi' : undefined} aria-label="Përshkrimi" value={l.description} onChange={(e) => setLine(k, { description: e.target.value })} />
            <Input label={k === 0 ? 'Sasia' : undefined} aria-label="Sasia" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(k, { quantity: e.target.value })} />
            <Input label={k === 0 ? 'Çmimi (€)' : undefined} aria-label="Çmimi me TVSH" inputMode="decimal" value={l.price} onChange={(e) => setLine(k, { price: e.target.value })} />
            <Select label={k === 0 ? 'TVSH' : undefined} aria-label="TVSH" value={String(l.vat_rate)} onChange={(e) => setLine(k, { vat_rate: Number(e.target.value) })} options={VAT_OPTIONS} />
            <button type="button" aria-label="Hiq rreshtin" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== k))} className="mb-1 flex h-10 w-9 items-center justify-center rounded-ctl text-muted hover:text-warn-700 disabled:opacity-30">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button type="button" className="self-start text-sm font-semibold text-brand-600" onClick={() => setLines([...lines, emptyLine()])}>
          + Shto rresht
        </button>
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}

function PaymentDialog({ inv, onClose, onSaved }: { inv: OfficeInvoice | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ amount: '', pay_date: kosovoDateISO(), method: 'bank' as 'cash' | 'bank' })
  useEffect(() => {
    if (inv) setF({ amount: String(Math.round((inv.total - inv.paid) * 100) / 100), pay_date: kosovoDateISO(), method: 'bank' })
  }, [inv])
  const save = useMutation({
    mutationFn: () => addOfficePayment({ invoice_id: inv!.id, amount: parseDecimal(f.amount) || undefined, pay_date: f.pay_date, method: f.method }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const delPay = useMutation({ mutationFn: deleteOfficePayment, onSuccess: () => (onSaved(), onClose()) })
  return (
    <Dialog
      open={Boolean(inv)}
      onClose={onClose}
      title={`Pagesë – ${inv?.inv_no ?? ''}`}
      subtitle={inv ? `${inv.client_name} · ${formatEUR(inv.total)}${inv.paid > 0 ? ` · mbetet ${formatEUR(inv.total - inv.paid)}` : ''}` : undefined}
      width="md:max-w-[440px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Ruaj pagesën
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Shuma (€)" inputMode="decimal" hint="Edhe pagesë e pjesshme" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <Input label="Data" type="date" value={f.pay_date} onChange={(e) => setF({ ...f, pay_date: e.target.value })} />
        <div className="sm:col-span-2">
          <Select label="Mënyra" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as 'cash' | 'bank' })} options={[{ value: 'bank', label: 'Bankë' }, { value: 'cash', label: 'Para në dorë' }]} />
        </div>
      </div>
      {inv && inv.payments.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-card border border-line text-sm">
          {inv.payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between px-3 py-2">
              <span>
                {formatDay(p.pay_date)} · {p.bank ? 'nga ekstrakti bankar' : p.method === 'cash' ? 'para në dorë' : 'bankë'}
              </span>
              <span className="flex items-center gap-2 tabular-nums">
                {formatEUR(p.amount)}
                <button type="button" aria-label="Fshi pagesën" onClick={() => delPay.mutate(p.id)} className="text-muted hover:text-warn-700">
                  <Trash2 className="h-4 w-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {(save.error || delPay.error) && <p className="mt-3 text-sm text-warn-700">{((save.error ?? delPay.error) as Error).message}</p>}
    </Dialog>
  )
}

/** A4 invoice of the office to its client, one per page. */
function OfficeInvoicePrint({ invoices, office }: { invoices: OfficeInvoice[]; office: OfficeProfile }) {
  const n2 = useMemo(() => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), [])
  const n3 = useMemo(() => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 }), [])
  return (
    <div className="print-root print-a4 hidden bg-white text-[12px] text-black">
      {invoices.map((i, k) => {
        const lines = i.lines?.length ? i.lines : [{ kind: 'other' as const, description: i.description, quantity: 1, unit_price: i.total, vat_rate: i.vat_rate, total: i.total, period: i.period }]
        const rates = [...new Set(lines.map((l) => l.vat_rate))].sort((a, b) => b - a)
        const byRate = rates.map((r) => {
          const gross = lines.filter((l) => l.vat_rate === r).reduce((a, l) => a + l.total, 0)
          const net = Math.round((gross / (1 + r / 100)) * 100) / 100
          return { r, gross, net, vat: Math.round((gross - net) * 100) / 100 }
        })
        return (
          <div key={i.id} style={{ breakAfter: k < invoices.length - 1 ? 'page' : 'auto' }}>
            <div className="flex justify-between border-b-2 border-black pb-3">
              <div>
                {office.logo && <img src={office.logo} alt="" className="mb-2 max-h-14 max-w-[160px] object-contain" />}
                <div className="text-[16px] font-semibold tracking-[-0.015em]">{office.office_name ?? 'Zyra e kontabilitetit'}</div>
                <div>{[office.address, office.city].filter(Boolean).join(', ')}</div>
                {office.nui && (
                  <div>
                    NUI {office.nui}
                    {office.vat_no ? ` · Nr. TVSH ${office.vat_no}` : ''}
                  </div>
                )}
                <div>{[office.phone, office.email].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="text-right">
                <div className="text-[20px] font-semibold tracking-[-0.015em]">{office.vat_no ? 'FATURË TATIMORE' : 'FATURË'}</div>
                <div>Nr. {i.inv_no}</div>
                <div>Data {formatDay(i.issue_date)}</div>
                {i.due_date && <div>Afati {formatDay(i.due_date)}</div>}
              </div>
            </div>
            <div className="mt-4">
              <div className="text-black/60">Klienti</div>
              <div className="font-semibold">{i.client_name}</div>
              {i.client_nui && <div>NUI {i.client_nui}</div>}
            </div>
            <table className="mt-6 w-full border-collapse">
              <thead>
                <tr className="border-b border-black text-left">
                  <th className="py-1.5">Përshkrimi</th>
                  <th className="py-1.5 text-right">Sasia</th>
                  <th className="py-1.5 text-right">Çmimi</th>
                  <th className="py-1.5 text-right">TVSH</th>
                  <th className="py-1.5 text-right">Vlera</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, j) => (
                  <tr key={j} className="border-b border-black/20">
                    <td className="py-2">{l.description}</td>
                    <td className="py-2 text-right">{n3.format(l.quantity)}</td>
                    <td className="py-2 text-right">{n2.format(l.unit_price)}</td>
                    <td className="py-2 text-right">{l.vat_rate}%</td>
                    <td className="py-2 text-right">{n2.format(l.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 flex justify-end">
              <div className="w-[300px]">
                {byRate.map((x) => (
                  <div key={x.r} className="flex justify-between text-black/70">
                    <span>
                      {x.r ? `Baza ${x.r}% ${n2.format(x.net)} · TVSH` : 'Pa TVSH'}
                    </span>
                    <span>{n2.format(x.r ? x.vat : x.gross)}</span>
                  </div>
                ))}
                <div className="mt-1 flex justify-between border-t-2 border-black pt-2 text-[15px] font-bold">
                  <span>PËR PAGESË</span>
                  <span>{n2.format(i.total - i.paid)} €</span>
                </div>
                {i.paid > 0 && (
                  <div className="flex justify-between text-black/60">
                    <span>Paguar më parë</span>
                    <span>{n2.format(i.paid)} €</span>
                  </div>
                )}
              </div>
            </div>
            {office.iban && (
              <p className="mt-8">
                Pagesa në llogarinë {office.bank ? `${office.bank} ` : ''}IBAN <b>{office.iban}</b>, me përshkrim “Fatura {i.inv_no}”.
              </p>
            )}
            {!office.vat_no && <p className="mt-2 text-black/60">Shitësi nuk është i regjistruar për TVSH.</p>}
            <div className="mt-16 grid grid-cols-2 gap-16 text-center">
              <div className="border-t border-black pt-1">Lëshoi</div>
              <div className="border-t border-black pt-1">Pranoi</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
