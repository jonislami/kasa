import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ClipboardList, Pencil, Plus, Receipt, Trash2, Undo2, X } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select } from '@/components/ui'
import { DateInput } from '@/components/ui/DateInput'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { addMonths, formatDay } from '@/features/accounting/api'
import { addDays } from '@/features/reports/api'
import {
  approveOfficeWork,
  deleteOfficeWork,
  fetchContracts,
  fetchOfficeWork,
  invoiceOfficeWork,
  saveOfficeWork,
  WORK_BILLING,
  WORK_STATUS,
  type OfficeWork,
  type WorkBilling,
} from './work'
import { MonthSwitch, useClientOptions } from './OfficeBilling'
import { downloadSheets } from './xls'

type Filter = 'open' | 'all'

/**
 * Punët e kryera: what the office did for each client. In the contract → done; billed apart → waits for the
 * administrator's approval, then goes on the next invoice or on an invoice of its own (billed only once).
 */
export function OfficeWorkPanel({ admin, month, onMonth }: { admin: boolean; month: string; onMonth: (m: string) => void }) {
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('open')
  const [edit, setEdit] = useState<Partial<OfficeWork> | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<string | null>(null)
  const to = addDays(addMonths(month, 1), -1)
  const work = useQuery({ queryKey: ['acc-office-work', month, filter], queryFn: () => fetchOfficeWork(month, to, null, filter) })
  const rows = work.data ?? []
  useEffect(() => setPicked(new Set()), [month, filter])
  const refresh = () => {
    for (const k of ['acc-office-work', 'acc-office-billing', 'acc-office-overview', 'acc-office-invoices', 'acc-contracts']) void qc.invalidateQueries({ queryKey: [k] })
    setPicked(new Set())
  }
  const approve = useMutation({ mutationFn: (v: { ids: string[]; on: boolean }) => approveOfficeWork(v.ids, v.on), onSuccess: refresh, onError: (e) => setMsg((e as Error).message) })
  const del = useMutation({ mutationFn: deleteOfficeWork, onSuccess: refresh, onError: (e) => setMsg((e as Error).message) })
  const invoice = useMutation({
    mutationFn: (ids: string[]) => invoiceOfficeWork(ids),
    onSuccess: (r) => (setMsg(`U lëshua fatura ${r.inv_no}.`), refresh()),
    onError: (e) => setMsg((e as Error).message),
  })
  const sel = rows.filter((w) => picked.has(w.id))
  const canApprove = sel.length > 0 && sel.every((w) => w.status === 'pending')
  const oneClient = sel.length > 0 && sel.every((w) => w.client_id === sel[0].client_id && w.status === 'approved')
  const sums = useMemo(
    () => ({
      pending: rows.filter((w) => w.status === 'pending').reduce((a, w) => a + w.total, 0),
      approved: rows.filter((w) => w.status === 'approved').reduce((a, w) => a + w.total, 0),
    }),
    [rows],
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MonthSwitch month={month} onChange={onMonth} />
          {(['open', 'all'] as Filter[]).map((k) => (
            <button key={k} type="button" onClick={() => setFilter(k)} className={cn('h-10 rounded-full border px-4 text-sm font-semibold', filter === k ? 'border-brand-600 bg-brand-100 text-brand-600' : 'border-line bg-white text-muted')}>
              {k === 'open' ? 'Pa faturuar (deri në fund të muajit)' : 'Të gjitha të muajit'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={!rows.length}
            onClick={() =>
              void downloadSheets(`punet-e-kryera-${month.slice(0, 7)}.xlsx`, [
                {
                  name: 'Punët',
                  columns: ['Data', 'Klienti', 'Shërbimi', 'Përshkrimi', 'Sasia', 'Çmimi', 'TVSH %', 'Vlera', 'Faturimi', 'Statusi', 'Fatura', 'Regjistroi'],
                  rows: rows.map((w) => [formatDay(w.work_date), w.client_name, w.service, w.description ?? '', w.quantity, w.unit_price, w.vat_rate, w.total, WORK_BILLING[w.billing], WORK_STATUS[w.status].label, w.inv_no ?? '', w.created_name ?? '']),
                },
              ])
            }
          >
            Excel
          </Button>
          <Button onClick={() => setEdit({ work_date: kosovoDateISO(), billing: 'next', quantity: 1, vat_rate: 0 })}>
            <Plus className="h-4 w-4" /> Regjistro punë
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
      {(sums.pending > 0 || sums.approved > 0) && (
        <div className="grid grid-cols-2 gap-3">
          <Card className="p-4">
            <div className="text-sm text-muted">Presin miratimin</div>
            <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(sums.pending)}</div>
          </Card>
          <Card className="p-4">
            <div className="text-sm text-muted">Të miratuara, presin faturën</div>
            <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(sums.approved)}</div>
          </Card>
        </div>
      )}
      {admin && sel.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-brand-600 bg-brand-100 px-4 py-2 text-sm">
          <span className="font-semibold text-brand-600">{sel.length} të zgjedhura</span>
          <Button size="sm" disabled={!canApprove} loading={approve.isPending} onClick={() => approve.mutate({ ids: sel.map((w) => w.id), on: true })}>
            <Check className="h-4 w-4" /> Mirato
          </Button>
          <Button size="sm" variant="secondary" disabled={!oneClient} loading={invoice.isPending} onClick={() => invoice.mutate(sel.map((w) => w.id))} title="Punët e miratuara të një klienti në një faturë të veçantë">
            <Receipt className="h-4 w-4" /> Faturë e veçantë
          </Button>
          <button type="button" className="ml-auto text-muted" onClick={() => setPicked(new Set())}>
            Hiq zgjedhjen
          </button>
        </div>
      )}
      <Card className="overflow-hidden">
        {work.isLoading ? (
          <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
        ) : work.error ? (
          <p className="p-5 text-sm text-warn-700">{(work.error as Error).message}</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={<ClipboardList className="h-6 w-6" />} title={filter === 'open' ? 'Asnjë punë pa faturuar' : 'Asnjë punë këtë muaj'} text="Regjistro punët që zyra kryen për klientët: të përfshira në kontratë, ose që faturohen veçmas." />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                {admin && (
                  <input
                    type="checkbox"
                    aria-label={`Zgjidh ${w.service}`}
                    className="h-5 w-5 accent-brand-600 disabled:opacity-30"
                    disabled={w.status === 'done' || w.status === 'billed'}
                    checked={picked.has(w.id)}
                    onChange={(e) => {
                      const next = new Set(picked)
                      if (e.target.checked) next.add(w.id)
                      else next.delete(w.id)
                      setPicked(next)
                    }}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {w.service} <span className="font-normal text-muted">· {w.client_name}</span>
                  </div>
                  <div className="truncate text-xs text-muted">
                    {[formatDay(w.work_date), WORK_BILLING[w.billing], w.description, w.created_name && `regjistroi ${w.created_name}`, w.inv_no && `fatura ${w.inv_no}`].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {w.billing !== 'included' && (
                  <div className="text-right tabular-nums">
                    <div className="font-semibold">{formatEUR(w.total)}</div>
                    {w.quantity !== 1 && (
                      <div className="text-xs text-muted">
                        {formatDecimal(w.quantity, 3)} × {formatEUR(w.unit_price)}
                      </div>
                    )}
                  </div>
                )}
                <Badge tone={WORK_STATUS[w.status].tone}>{WORK_STATUS[w.status].label}</Badge>
                <div className="flex gap-1">
                  {admin && w.status === 'pending' && (
                    <Button size="sm" onClick={() => approve.mutate({ ids: [w.id], on: true })}>
                      Mirato
                    </Button>
                  )}
                  {admin && w.status === 'approved' && (
                    <>
                      <Button size="sm" variant="secondary" title="Faturë e veçantë vetëm për këtë punë" onClick={() => confirm(`Të lëshoj faturë të veçantë për “${w.service}” (${formatEUR(w.total)})?`) && invoice.mutate([w.id])}>
                        <Receipt className="h-4 w-4" /> Faturo
                      </Button>
                      <button type="button" title="Ktheje te “Pret miratimin”" aria-label="Ktheje" onClick={() => approve.mutate({ ids: [w.id], on: false })} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-amber-700">
                        <Undo2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  {w.status !== 'billed' && (admin || w.status !== 'approved') && (
                    <>
                      <button type="button" aria-label="Ndrysho" onClick={() => setEdit(w)} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-brand-600">
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button type="button" aria-label="Fshi" onClick={() => confirm(`Ta fshij punën “${w.service}”?`) && del.mutate(w.id)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {!admin && <p className="text-sm text-muted">Punët që faturohen veçmas i miraton administratori i zyrës para se të kalojnë në faturë.</p>}
      <WorkDialog value={edit} admin={admin} onClose={() => setEdit(null)} onSaved={refresh} />
    </div>
  )
}

function WorkDialog({ value, admin, onClose, onSaved }: { value: Partial<OfficeWork> | null; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const clients = useClientOptions(Boolean(value))
  const contracts = useQuery({ queryKey: ['acc-contracts'], queryFn: fetchContracts, enabled: Boolean(value) && admin, staleTime: 60_000 })
  const [f, setF] = useState({ client_id: '', work_date: '', service: '', description: '', quantity: '1', price: '', vat_rate: 0, billing: 'next' as WorkBilling, approve: true })
  useEffect(() => {
    if (!value) return
    setF({
      client_id: value.client_id ?? '',
      work_date: value.work_date ?? kosovoDateISO(),
      service: value.service ?? '',
      description: value.description ?? '',
      quantity: formatDecimal(value.quantity ?? 1, 3),
      price: value.unit_price ? formatDecimal(value.unit_price, 2) : '',
      vat_rate: value.vat_rate ?? 0,
      billing: value.billing ?? 'next',
      approve: value.id ? value.status === 'approved' : true,
    })
  }, [value])
  // the services of the client's contract: picking one fills in whether it is in the fee and its price
  const contract = (contracts.data ?? []).find((r) => r.client_id === f.client_id)?.contract ?? null
  const items = contract?.items ?? []
  const save = useMutation({
    mutationFn: () =>
      saveOfficeWork({
        id: value?.id,
        client_id: f.client_id,
        work_date: f.work_date,
        service: f.service,
        description: f.description || null,
        quantity: parseDecimal(f.quantity) || 1,
        unit_price: f.billing === 'included' ? 0 : parseDecimal(f.price) || 0,
        vat_rate: f.vat_rate,
        billing: f.billing,
        approve: admin ? f.approve : undefined,
      }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const total = f.billing === 'included' ? 0 : Math.round((parseDecimal(f.quantity) || 0) * (parseDecimal(f.price) || 0) * 100) / 100
  return (
    <Dialog
      open={Boolean(value)}
      onClose={onClose}
      title={value?.id ? 'Ndrysho punën' : 'Regjistro punë të kryer'}
      width="md:max-w-[600px]"
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold tabular-nums">{f.billing === 'included' ? 'Në tarifën e kontratës' : `Vlera ${formatEUR(total)}`}</span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Anulo
            </Button>
            <Button loading={save.isPending} disabled={!f.client_id || !f.service.trim() || (f.billing !== 'included' && total <= 0)} onClick={() => save.mutate()}>
              Ruaj
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Select label="Klienti" value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })} options={[{ value: '', label: 'Zgjidh klientin' }, ...(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
        </div>
        {items.length > 0 && (
          <div className="sm:col-span-2">
            <Select
              label="Shërbim nga kontrata"
              value=""
              onChange={(e) => {
                const it = items.find((i) => i.name === e.target.value)
                if (it) setF({ ...f, service: it.name, billing: it.included ? 'included' : 'next', price: it.included ? '' : formatDecimal(it.price, 2), vat_rate: it.vat_rate })
              }}
              options={[{ value: '', label: 'Zgjidh…' }, ...items.map((i) => ({ value: i.name, label: `${i.name} – ${i.included ? 'në tarifë' : formatEUR(i.price)}` }))]}
            />
          </div>
        )}
        <Input label="Shërbimi" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} />
        <DateInput label="Data" value={f.work_date} onChange={(e) => setF({ ...f, work_date: e.target.value })} />
        <div className="sm:col-span-2">
          <Input label="Përshkrimi (del në faturë)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Select
            label="Faturimi"
            value={f.billing}
            onChange={(e) => setF({ ...f, billing: e.target.value as WorkBilling })}
            options={(Object.keys(WORK_BILLING) as WorkBilling[]).map((k) => ({ value: k, label: WORK_BILLING[k] }))}
          />
        </div>
        {f.billing !== 'included' && (
          <>
            <Input label="Sasia" inputMode="decimal" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
            <Input label="Çmimi me TVSH (€)" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
            <Select label="TVSH" value={String(f.vat_rate)} onChange={(e) => setF({ ...f, vat_rate: Number(e.target.value) })} options={[{ value: '0', label: 'Pa TVSH (0%)' }, { value: '18', label: '18%' }, { value: '8', label: '8%' }]} />
            {admin && (
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.approve} onChange={(e) => setF({ ...f, approve: e.target.checked })} /> E miratuar për faturim
              </label>
            )}
          </>
        )}
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}
