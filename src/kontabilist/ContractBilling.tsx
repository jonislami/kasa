import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, FileSignature, Plus, Receipt, Trash2, Wallet } from 'lucide-react'
import { Badge, Button, Dialog, Input, Select } from '@/components/ui'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { addMonths, formatDay, monthName, monthStart } from '@/features/accounting/api'
import type { Client } from './api'
import { MonthStepper } from './ClientsPage'
import { PAY_TONE_CLASS, payState } from './today'
import {
  addOfficePayment,
  approveOfficeWork,
  CONTRACT_STATUS,
  deleteOfficeWork,
  fetchBillingPreview,
  fetchClientContract,
  fetchOfficeWork,
  invoiceOfficeWork,
  issueBilling,
  saveContract,
  saveOfficeWork,
  WORK_BILLING,
  WORK_STATUS,
  type Contract,
  type ContractItem,
  type ContractStatus,
  type OfficeInvoiceRow,
  type WorkBilling,
} from './officeBilling'

const KEYS = ['acc-client-contract', 'acc-office-work', 'acc-office-billing', 'acc-today'] as const

/**
 * "Kontrata dhe faturimi" on a company's card: what the office bills this company – the monthly fee and the services
 * in it, extra work approved, the next invoice (fee + work, one line each), the last invoice and what the company owes.
 * The invoice comes from the same billing as for all companies at once, so a month or a work is never billed twice.
 * Only the office administrator sees it (the database returns nothing to the others).
 */
export function ContractBilling({ client }: { client: Client }) {
  const qc = useQueryClient()
  const today = kosovoDateISO()
  const [month, setMonth] = useState(() => monthStart())
  const [editContract, setEditContract] = useState(false)
  const [work, setWork] = useState(false)
  const [payInv, setPayInv] = useState<OfficeInvoiceRow | null>(null)
  const refresh = () => KEYS.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }))

  const data = useQuery({ queryKey: ['acc-client-contract', client.id], queryFn: () => fetchClientContract(client.id), retry: false })
  const admin = data.data != null
  const works = useQuery({ queryKey: ['acc-office-work', client.id, 'open'], queryFn: () => fetchOfficeWork('2000-01-01', addMonths(monthStart(), 12), client.id, 'open'), enabled: admin, retry: false })
  const preview = useQuery({ queryKey: ['acc-office-billing', month], queryFn: () => fetchBillingPreview(month), enabled: admin, retry: false })
  // the current month, for the next billing date (the same query when the stepper is on it)
  const now = useQuery({ queryKey: ['acc-office-billing', monthStart()], queryFn: () => fetchBillingPreview(monthStart()), enabled: admin, retry: false })

  const issue = useMutation({ mutationFn: () => issueBilling(month, [client.id]), onSuccess: refresh })
  const approve = useMutation({ mutationFn: (ids: string[]) => approveOfficeWork(ids, true), onSuccess: refresh })
  const delWork = useMutation({ mutationFn: deleteOfficeWork, onSuccess: refresh })
  const separate = useMutation({ mutationFn: (ids: string[]) => invoiceOfficeWork(ids), onSuccess: refresh })

  if (data.isLoading) return <Section><p className="px-4 py-6 text-[13px] text-muted">Duke ngarkuar…</p></Section>
  // not the office administrator, or before 0062: nothing to show
  if (data.error || !data.data) return null

  const { contract: c, open, invoices } = data.data
  const row = (preview.data ?? []).find((r) => r.client_id === client.id)
  const lines = row ? [...(row.fee > 0 ? [{ key: 'fee', text: `${c?.services || 'Shërbime të kontabilitetit'} – ${monthName(month)}`, sub: 'Tarifa mujore', total: row.fee }] : []), ...row.works.map((w) => ({ key: w.id, text: w.service + (w.description ? ` – ${w.description}` : ''), sub: `Punë shtesë · ${formatDay(w.work_date)}`, total: w.total }))] : []
  const toBill = lines.reduce((s, l) => s + l.total, 0)
  const last = invoices.find((i) => i.status !== 'cancelled') ?? null
  const overdue = invoices.filter((i) => i.status === 'open' && i.due_date && i.due_date < today).reduce((s, i) => s + i.total - i.paid, 0)
  // next billing date: this month's billing day while its fee is not billed, otherwise next month's
  const billDay = Math.min(28, c?.billing_day ?? 1)
  const dayOf = (m: string) => `${m.slice(0, 8)}${String(billDay).padStart(2, '0')}`
  const monthBilled = Boolean((now.data ?? []).find((r) => r.client_id === client.id)?.billed_inv)
  const nextBill = c && c.status === 'active' && c.monthly_fee > 0 ? (monthBilled ? dayOf(addMonths(monthStart(), 1)) : dayOf(monthStart())) : null
  const openWorks = works.data ?? []
  const pending = openWorks.filter((w) => w.status === 'pending')
  const included = (c?.items ?? []).filter((i) => i.included)
  const apart = (c?.items ?? []).filter((i) => !i.included)

  return (
    <Section
      actions={
        <>
          <Button size="sm" variant="secondary" onClick={() => setWork(true)}>
            <Plus className="h-4 w-4" /> Punë shtesë
          </Button>
          <Button size="sm" variant={c ? 'secondary' : 'primary'} onClick={() => setEditContract(true)}>
            <FileSignature className="h-4 w-4" /> {c ? 'Ndrysho kontratën' : 'Shto kontratë'}
          </Button>
        </>
      }
    >
      {/* the four facts */}
      <div className="grid gap-px border-b border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        <Fact label="Tarifa mujore" value={c ? formatEUR(c.monthly_fee) : '—'} sub={c ? [c.vat_rate ? `me TVSH ${c.vat_rate}%` : 'pa TVSH', `nga ${formatDay(c.start_date)}`].join(' · ') : 'Pa kontratë'} badge={c && c.status !== 'active' ? CONTRACT_STATUS[c.status] : undefined} />
        <Fact label="Faturimi i ardhshëm" value={nextBill ? formatDay(nextBill) : '—'} sub={nextBill ? `afati i pagesës ${c?.payment_days ?? 15} ditë` : c ? 'kontrata nuk faturon' : 'vendos tarifën mujore'} />
        <Fact label="Fatura e fundit" value={last ? formatEUR(last.total) : '—'} sub={last ? `${last.inv_no} · ${formatDay(last.issue_date)}` : 'ende pa faturë'} />
        <Fact label="Borxhi ndaj zyrës" value={formatEUR(open)} sub={overdue > 0.005 ? `${formatEUR(overdue)} me vonesë` : open > 0.005 ? 'brenda afatit' : 'asgjë e papaguar'} tone={overdue > 0.005 ? 'late' : open > 0.005 ? undefined : 'paid'} />
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-2">
        {/* services */}
        <div>
          <h3 className="mb-1.5 text-[13px] font-semibold">Shërbimet e përfshira në tarifë</h3>
          {included.length || c?.services ? (
            <ul className="flex flex-wrap gap-1.5">
              {(included.length ? included.map((i) => i.name) : [c!.services!]).map((s) => (
                <li key={s} className="rounded-full bg-[#F2F4F7] px-2.5 py-1 text-[12px]">{s}</li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-muted">Asnjë shërbim i shënuar.</p>
          )}
          {apart.length > 0 && (
            <>
              <h3 className="mb-1.5 mt-3 text-[13px] font-semibold">Faturohen veçmas</h3>
              <ul className="text-[13px]">
                {apart.map((i) => (
                  <li key={i.name} className="flex justify-between border-b border-line py-1">
                    <span>{i.name}</span>
                    <span className="tabular-nums text-muted">{formatEUR(i.price)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="mt-4 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold">Punët shtesë pa faturuar</h3>
            {pending.length > 0 && (
              <Button size="sm" variant="ghost" loading={approve.isPending} onClick={() => approve.mutate(pending.map((w) => w.id))}>
                <Check className="h-4 w-4" /> Mirato të gjitha ({pending.length})
              </Button>
            )}
          </div>
          {openWorks.length === 0 ? (
            <p className="text-[13px] text-muted">Asnjë punë shtesë në pritje.</p>
          ) : (
            <ul className="mt-1 text-[13px]">
              {openWorks.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{w.service}{w.description && <span className="text-muted"> – {w.description}</span>}</span>
                    <span className="text-[12px] text-muted">{formatDay(w.work_date)} · {WORK_BILLING[w.billing]}{w.created_name && ` · ${w.created_name}`}</span>
                  </span>
                  <span className="tabular-nums">{formatEUR(w.total)}</span>
                  <Badge tone={WORK_STATUS[w.status].tone}>{WORK_STATUS[w.status].label}</Badge>
                  {w.status === 'pending' && (
                    <Button size="sm" variant="secondary" onClick={() => approve.mutate([w.id])}>
                      Mirato
                    </Button>
                  )}
                  {w.status === 'approved' && w.billing === 'separate' && (
                    <Button size="sm" variant="secondary" loading={separate.isPending} onClick={() => separate.mutate([w.id])}>
                      Faturë e veçantë
                    </Button>
                  )}
                  <button type="button" aria-label="Fshi punën" onClick={() => confirm('Ta fshij këtë punë?') && delWork.mutate(w.id)} className="flex h-7 w-7 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(approve.error || delWork.error || separate.error) && <p className="mt-2 text-[13px] text-warn-700">{((approve.error || delWork.error || separate.error) as Error).message}</p>}
        </div>

        {/* the invoice of the month */}
        <div className="rounded-card border border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <h3 className="flex-1 text-[13px] font-semibold">Fatura e muajit</h3>
            <MonthStepper month={month} onChange={setMonth} max={addMonths(monthStart(), 1)} />
          </div>
          {preview.isLoading ? (
            <p className="px-3 py-4 text-[13px] text-muted">Duke ngarkuar…</p>
          ) : lines.length === 0 ? (
            <p className="px-3 py-4 text-[13px] text-muted">
              {row?.billed_inv ? `${monthName(month)} është faturuar me ${row.billed_inv}. Nuk faturohet sërish.` : c ? `Asgjë për t'u faturuar për ${monthName(month)}.` : 'Shto kontratën me tarifën mujore që zyra ta faturojë.'}
            </p>
          ) : (
            <>
              <table className="w-full text-[13px]">
                <tbody>
                  {lines.map((l, k) => (
                    <tr key={l.key} className="border-b border-line">
                      <td className="w-6 px-3 py-1.5 text-muted">{k + 1}</td>
                      <td className="py-1.5">
                        {l.text}
                        <span className="block text-[12px] text-muted">{l.sub}</span>
                      </td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatEUR(l.total)}</td>
                    </tr>
                  ))}
                  <tr className="bg-[#F5F6F8] font-semibold">
                    <td />
                    <td className="py-1.5">Gjithsej ({lines.length} rreshta)</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{formatEUR(toBill)}</td>
                  </tr>
                </tbody>
              </table>
              <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <span className="flex-1 text-[12px] text-muted">
                  {row?.billed_inv ? `Tarifa e ${monthName(month)} është në ${row.billed_inv}; faturohen vetëm punët.` : `Data e faturës ${formatDay(row!.bill_date < today ? row!.bill_date : today)}.`}
                </span>
                <Button size="sm" loading={issue.isPending} onClick={() => issue.mutate()}>
                  <Receipt className="h-4 w-4" /> Lësho faturën {formatEUR(toBill)}
                </Button>
              </div>
            </>
          )}
          {issue.data && (
            <p className={cn('px-3 pb-2.5 text-[13px]', issue.data.issued ? 'text-[#166534]' : 'text-warn-700')}>
              {issue.data.issued ? `U lëshua fatura ${issue.data.invoices.map((i) => i.inv_no).join(', ')}.` : issue.data.skipped.map((s) => s.reason).join(' ') || 'Asgjë për t\'u faturuar.'}
            </p>
          )}
          {issue.error && <p className="px-3 pb-2.5 text-[13px] text-warn-700">{(issue.error as Error).message}</p>}
        </div>
      </div>

      {/* invoices of the office to this company */}
      {invoices.length > 0 && (
        <div className="border-t border-line px-4 pb-4 pt-3">
          <h3 className="mb-1.5 text-[13px] font-semibold">Faturat e zyrës</h3>
          <table className="w-full text-[13px]">
            <tbody>
              {invoices.slice(0, 8).map((i) => {
                const st = i.status === 'cancelled' ? null : payState({ total: i.total, paid: i.paid, open: i.total - i.paid, due_date: i.due_date, doc_date: i.issue_date }, today)
                return (
                  <tr key={i.id} className="border-b border-line">
                    <td className="w-[110px] py-1.5 tabular-nums">{i.inv_no}</td>
                    <td className="w-[90px] py-1.5 tabular-nums text-muted">{formatDay(i.issue_date)}</td>
                    <td className="max-w-0 truncate py-1.5 text-muted">{i.description}</td>
                    <td className="w-[100px] py-1.5 text-right tabular-nums">{formatEUR(i.total)}</td>
                    <td className="w-[230px] py-1.5 pl-3">
                      {st ? (
                        <span className="flex flex-wrap gap-1">
                          <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS[st.tone === 'late' ? 'neutral' : st.tone])}>{st.label}</span>
                          {st.late && <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS.late)}>{st.late}</span>}
                        </span>
                      ) : (
                        <span className="text-[12px] text-muted">E anuluar</span>
                      )}
                    </td>
                    <td className="w-[130px] py-1.5 text-right">
                      {i.status === 'open' && (
                        <Button size="sm" variant="secondary" onClick={() => setPayInv(i)}>
                          <Wallet className="h-3.5 w-3.5" /> Pagesë
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <ContractDialog value={editContract ? { clientId: client.id, name: client.name, contract: c } : null} onClose={() => setEditContract(false)} onSaved={refresh} />
      <WorkDialog open={work} onClose={() => setWork(false)} clientId={client.id} contract={c} onSaved={refresh} />
      <PayDialog inv={payInv} onClose={() => setPayInv(null)} onSaved={refresh} />
    </Section>
  )
}

function Section({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border border-line bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <h2 className="flex-1 text-[16px] font-semibold tracking-[-0.01em]">Kontrata dhe faturimi</h2>
        {actions}
      </div>
      {children}
    </section>
  )
}

function Fact({ label, value, sub, tone, badge }: { label: string; value: string; sub: string; tone?: 'late' | 'paid'; badge?: { label: string; tone: 'success' | 'amber' | 'neutral' } }) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">
        {label} {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
      </div>
      <div className={cn('text-[22px] font-semibold leading-tight tabular-nums', tone === 'late' ? 'text-warn-700' : tone === 'paid' ? 'text-[#166534]' : 'text-ink')}>{value}</div>
      <div className={cn('text-[12px]', tone === 'late' ? 'font-semibold text-warn-700' : 'text-muted')}>{sub}</div>
    </div>
  )
}

function ContractDialog({ value, onClose, onSaved }: { value: { clientId: string; name: string; contract: Contract | null } | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ start_date: '', end_date: '', monthly_fee: '', vat_rate: 0, services: '', billing_day: 1, payment_days: 15, status: 'active' as ContractStatus, note: '' })
  const [items, setItems] = useState<(Omit<ContractItem, 'price'> & { price: string })[]>([])
  useEffect(() => {
    if (!value) return
    const c = value.contract
    setF({
      start_date: c?.start_date ?? kosovoDateISO().slice(0, 8) + '01',
      end_date: c?.end_date ?? '',
      monthly_fee: c ? formatDecimal(c.monthly_fee, 2) : '',
      vat_rate: c?.vat_rate ?? 0,
      services: c?.services ?? 'Kontabiliteti mujor, deklarimi i TVSH-së dhe i pagave',
      billing_day: c?.billing_day ?? 1,
      payment_days: c?.payment_days ?? 15,
      status: c?.status ?? 'active',
      note: c?.note ?? '',
    })
    setItems((c?.items ?? []).map((i) => ({ ...i, price: i.price ? formatDecimal(i.price, 2) : '' })))
  }, [value])
  const save = useMutation({
    mutationFn: () =>
      saveContract({
        client_id: value!.clientId,
        start_date: f.start_date,
        end_date: f.end_date || null,
        monthly_fee: parseDecimal(f.monthly_fee) || 0,
        vat_rate: f.vat_rate,
        services: f.services,
        billing_day: f.billing_day,
        payment_days: f.payment_days,
        status: f.status,
        active: f.status === 'active',
        note: f.note,
        items: items.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), included: i.included, price: i.included ? 0 : parseDecimal(i.price) || 0, vat_rate: i.vat_rate })),
      }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  return (
    <Dialog
      open={Boolean(value)}
      onClose={onClose}
      title={`Kontrata – ${value?.name ?? ''}`}
      width="md:max-w-[640px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Input label="Përshkrimi i tarifës në faturë" value={f.services} onChange={(e) => setF({ ...f, services: e.target.value })} />
        </div>
        <Input label="Tarifa mujore me TVSH (€)" inputMode="decimal" value={f.monthly_fee} onChange={(e) => setF({ ...f, monthly_fee: e.target.value })} />
        <Select label="TVSH" value={String(f.vat_rate)} onChange={(e) => setF({ ...f, vat_rate: Number(e.target.value) })} options={[{ value: '0', label: 'Pa TVSH (0%)' }, { value: '18', label: '18%' }, { value: '8', label: '8%' }]} />
        <Input label="Nga data" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />
        <Input label="Deri (bosh = pa afat)" type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />
        <Input label="Faturohet më (dita e muajit)" inputMode="numeric" value={String(f.billing_day)} onChange={(e) => setF({ ...f, billing_day: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })} />
        <Input label="Afati i pagesës (ditë)" inputMode="numeric" value={String(f.payment_days)} onChange={(e) => setF({ ...f, payment_days: Math.min(120, Math.max(0, Number(e.target.value) || 0)) })} />
        <div className="sm:col-span-2">
          <Select
            label="Statusi (e pezulluar ose e përfunduar nuk faturohet)"
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value as ContractStatus })}
            options={(Object.keys(CONTRACT_STATUS) as ContractStatus[]).map((k) => ({ value: k, label: CONTRACT_STATUS[k].label }))}
          />
        </div>
        <div className="sm:col-span-2">
          <Input label="Shënim" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </div>
      </div>
      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">Shërbimet e kontratës</h3>
          <button type="button" className="text-sm font-semibold text-brand-600" onClick={() => setItems([...items, { name: '', included: true, price: '', vat_rate: f.vat_rate }])}>
            + Shto shërbim
          </button>
        </div>
        {items.length === 0 ? (
          <p className="text-sm text-muted">Shëno shërbimet që përfshihen në tarifë (librat, TVSH-ja, pagat) dhe ato që faturohen veçmas me çmimin e tyre (p.sh. deklarata vjetore).</p>
        ) : (
          <div className="flex flex-col gap-2">
            {items.map((it, k) => {
              const set = (patch: Partial<typeof it>) => setItems(items.map((x, i) => (i === k ? { ...x, ...patch } : x)))
              return (
                <div key={k} className="grid grid-cols-[1fr_150px_90px_90px_36px] items-end gap-2">
                  <Input aria-label="Shërbimi" placeholder="Shërbimi" value={it.name} onChange={(e) => set({ name: e.target.value })} />
                  <Select aria-label="Si faturohet" value={it.included ? 'in' : 'out'} onChange={(e) => set({ included: e.target.value === 'in' })} options={[{ value: 'in', label: 'Në tarifë' }, { value: 'out', label: 'Faturohet veçmas' }]} />
                  <Input aria-label="Çmimi me TVSH" placeholder="Çmimi" inputMode="decimal" disabled={it.included} value={it.included ? '' : it.price} onChange={(e) => set({ price: e.target.value })} />
                  <Select aria-label="TVSH" disabled={it.included} value={String(it.vat_rate)} onChange={(e) => set({ vat_rate: Number(e.target.value) })} options={[{ value: '0', label: '0%' }, { value: '18', label: '18%' }, { value: '8', label: '8%' }]} />
                  <button type="button" aria-label="Hiq shërbimin" onClick={() => setItems(items.filter((_, i) => i !== k))} className="mb-1 flex h-10 w-9 items-center justify-center rounded-ctl text-muted hover:text-warn-700">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}

/** Extra work done for the company: the administrator's is approved at once, a member's waits for approval. */
function WorkDialog({ open, onClose, clientId, contract, onSaved }: { open: boolean; onClose: () => void; clientId: string; contract: Contract | null; onSaved: () => void }) {
  const empty = { work_date: kosovoDateISO(), service: '', description: '', quantity: '1', unit_price: '', vat_rate: contract?.vat_rate ?? 0, billing: 'next' as WorkBilling }
  const [f, setF] = useState(empty)
  useEffect(() => {
    if (open) setF(empty)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const apart = (contract?.items ?? []).filter((i) => !i.included)
  const save = useMutation({
    mutationFn: () =>
      saveOfficeWork({
        client_id: clientId,
        work_date: f.work_date,
        service: f.service,
        description: f.description || null,
        quantity: parseDecimal(f.quantity) || 1,
        unit_price: f.billing === 'included' ? 0 : parseDecimal(f.unit_price) || 0,
        vat_rate: f.vat_rate,
        billing: f.billing,
        approve: true,
      }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Punë shtesë"
      subtitle="Puna e miratuar shtohet si rresht i veçantë në faturën e radhës (ose në një faturë të veçantë), vetëm një herë."
      width="md:max-w-[560px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!f.service.trim()} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {apart.length > 0 && (
          <div className="sm:col-span-2">
            <Select
              label="Nga shërbimet e kontratës"
              value=""
              onChange={(e) => {
                const it = apart.find((i) => i.name === e.target.value)
                if (it) setF({ ...f, service: it.name, unit_price: formatDecimal(it.price, 2), vat_rate: it.vat_rate })
              }}
              options={[{ value: '', label: '— zgjidh ose shkruaj më poshtë —' }, ...apart.map((i) => ({ value: i.name, label: `${i.name} · ${formatEUR(i.price)}` }))]}
            />
          </div>
        )}
        <div className="sm:col-span-2">
          <Input label="Shërbimi" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} placeholder="p.sh. Deklarata vjetore e tatimit" />
        </div>
        <div className="sm:col-span-2">
          <Input label="Përshkrimi (opsional)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <Input label="Data" type="date" value={f.work_date} onChange={(e) => setF({ ...f, work_date: e.target.value })} />
        <Select label="Faturimi" value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value as WorkBilling })} options={(Object.keys(WORK_BILLING) as WorkBilling[]).map((k) => ({ value: k, label: WORK_BILLING[k] }))} />
        {f.billing !== 'included' && (
          <>
            <Input label="Sasia" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
            <Input label="Çmimi me TVSH (€)" inputMode="decimal" value={f.unit_price} onChange={(e) => setF({ ...f, unit_price: e.target.value })} />
            <Select label="TVSH" value={String(f.vat_rate)} onChange={(e) => setF({ ...f, vat_rate: Number(e.target.value) })} options={[{ value: '0', label: '0%' }, { value: '18', label: '18%' }, { value: '8', label: '8%' }]} />
          </>
        )}
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}

function PayDialog({ inv, onClose, onSaved }: { inv: OfficeInvoiceRow | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ amount: '', date: kosovoDateISO(), method: 'bank' as 'cash' | 'bank' })
  useEffect(() => {
    if (inv) setF({ amount: formatDecimal(inv.total - inv.paid, 2), date: kosovoDateISO(), method: 'bank' })
  }, [inv])
  const save = useMutation({
    mutationFn: () => addOfficePayment({ invoice_id: inv!.id, amount: parseDecimal(f.amount), pay_date: f.date, method: f.method }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  return (
    <Dialog
      open={Boolean(inv)}
      onClose={onClose}
      title={`Pagesë për ${inv?.inv_no ?? ''}`}
      subtitle={inv ? `Totali ${formatEUR(inv.total)} · mbeten ${formatEUR(inv.total - inv.paid)}` : undefined}
      width="md:max-w-[460px]"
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
      <div className="grid gap-3 sm:grid-cols-3">
        <Input label="Shuma" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <Input label="Data" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        <Select label="Mënyra" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as 'cash' | 'bank' })} options={[{ value: 'bank', label: 'Bankë' }, { value: 'cash', label: 'Kesh' }]} />
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}
