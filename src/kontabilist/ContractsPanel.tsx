import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileSignature, Pause, Play, Receipt, Square, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select } from '@/components/ui'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { formatDay } from '@/features/accounting/api'
import { CONTRACT_STATUS, deleteContract, fetchContracts, saveContract, setContractStatus, type Contract, type ContractItem, type ContractRow, type ContractStatus } from './work'
import { downloadSheets } from './xls'

/**
 * Service contracts of all clients: the services included in the fee and those billed apart, the fee, the period, the
 * billing day, the status (a suspended or ended contract is not billed any more) and what each client owes (admins).
 */
export function ContractsPanel({ onBilling }: { onBilling?: (clientId: string) => void }) {
  const qc = useQueryClient()
  const contracts = useQuery({ queryKey: ['acc-contracts'], queryFn: fetchContracts })
  const status = useMutation({
    mutationFn: (v: { clientId: string; status: ContractStatus }) => setContractStatus(v.clientId, v.status),
    onSuccess: () => {
      for (const k of ['acc-contracts', 'acc-client-contract', 'acc-office-billing', 'acc-office-overview']) void qc.invalidateQueries({ queryKey: [k] })
    },
  })
  const [edit, setEdit] = useState<{ clientId: string; name: string; contract: Contract | null } | null>(null)
  const [onlyMissing, setOnlyMissing] = useState(false)
  const rows = (contracts.data ?? []).filter((r) => r.client_active && (!onlyMissing || !r.contract))
  const monthly = (contracts.data ?? []).reduce((a, r) => a + (r.contract?.status === 'active' ? r.contract.monthly_fee : 0), 0)
  const open = (contracts.data ?? []).reduce((a, r) => a + r.open, 0)
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Card className="p-4">
          <div className="text-sm text-muted">Tarifat mujore (aktive)</div>
          <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(monthly)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted">Klientët i detyrohen zyrës</div>
          <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{formatEUR(open)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-sm text-muted">Pa kontratë</div>
          <div className="mt-1 text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{(contracts.data ?? []).filter((r) => r.client_active && !r.contract).length}</div>
        </Card>
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Vetëm klientët pa kontratë
          </label>
          <Button
            variant="secondary"
            size="sm"
            disabled={!rows.length}
            onClick={() =>
              void downloadSheets('kontratat.xlsx', [
                {
                  name: 'Kontratat',
                  columns: ['Klienti', 'NUI', 'Shërbimet', 'Të përfshira', 'Faturohen veçmas', 'Tarifa mujore', 'TVSH %', 'Nga', 'Deri', 'Dita e faturimit', 'Statusi', 'Detyrimi', 'Me afat të kaluar'],
                  rows: rows.map((r) => [
                    r.client_name,
                    r.client_nui ?? '',
                    r.contract?.services ?? '',
                    (r.contract?.items ?? []).filter((i) => i.included).map((i) => i.name).join(', '),
                    (r.contract?.items ?? []).filter((i) => !i.included).map((i) => `${i.name} ${i.price}`).join(', '),
                    r.contract?.monthly_fee ?? '',
                    r.contract?.vat_rate ?? '',
                    r.contract ? formatDay(r.contract.start_date) : '',
                    r.contract?.end_date ? formatDay(r.contract.end_date) : '',
                    r.contract?.billing_day ?? '',
                    r.contract?.status ? CONTRACT_STATUS[r.contract.status].label : '',
                    r.open,
                    r.overdue,
                  ]),
                },
              ])
            }
          >
            Excel
          </Button>
        </div>
        {contracts.isLoading ? (
          <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
        ) : contracts.error ? (
          <p className="p-5 text-sm text-warn-700">{(contracts.error as Error).message}</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={<FileSignature className="h-6 w-6" />} title="Asnjë klient" />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r: ContractRow) => (
              <li key={r.client_id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{r.client_name}</div>
                  <div className="truncate text-xs text-muted">
                    {r.contract
                      ? [
                          r.contract.services,
                          `nga ${formatDay(r.contract.start_date)}`,
                          r.contract.end_date && `deri ${formatDay(r.contract.end_date)}`,
                          `faturohet më ${r.contract.billing_day} të muajit`,
                          r.last_period && `faturuar deri ${formatDay(r.last_period).slice(3)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : 'Pa kontratë'}
                  </div>
                  {r.contract && (r.contract.items?.length ?? 0) > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {r.contract.items!.map((i) => (
                        <span key={i.id ?? i.name} className={cn('rounded-md px-1.5 py-0.5 text-[11px]', i.included ? 'bg-ok-100 text-ok-700' : 'bg-amber-100 text-amber-700')}>
                          {i.name}
                          {!i.included && ` · ${formatEUR(i.price)}`}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {r.contract && (
                  <div className="text-right">
                    <div className="font-semibold tabular-nums">{formatEUR(r.contract.monthly_fee)}/muaj</div>
                    {r.open > 0 && <div className={cn('text-xs', r.overdue > 0 ? 'font-semibold text-warn-700' : 'text-muted')}>detyrim {formatEUR(r.open)}</div>}
                  </div>
                )}
                {r.contract?.status && <Badge tone={CONTRACT_STATUS[r.contract.status].tone}>{CONTRACT_STATUS[r.contract.status].label}</Badge>}
                {(r.pending_work ?? 0) > 0 && <Badge tone="amber">{r.pending_work} punë pa faturuar</Badge>}
                <div className="flex gap-1">
                  {r.contract && r.contract.status === 'active' && (
                    <button type="button" title="Pezullo – ndalet faturimi" aria-label="Pezullo" onClick={() => confirm(`Ta pezulloj kontratën e ${r.client_name}? Faturimi i muajve të ardhshëm ndalet.`) && status.mutate({ clientId: r.client_id, status: 'suspended' })} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-amber-700">
                      <Pause className="h-4 w-4" />
                    </button>
                  )}
                  {r.contract && r.contract.status !== 'active' && (
                    <button type="button" title="Rifillo kontratën" aria-label="Rifillo" onClick={() => status.mutate({ clientId: r.client_id, status: 'active' })} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-brand-600">
                      <Play className="h-4 w-4" />
                    </button>
                  )}
                  {r.contract && r.contract.status !== 'ended' && (
                    <button type="button" title="Përfundo kontratën" aria-label="Përfundo" onClick={() => confirm(`Ta përfundoj kontratën e ${r.client_name}? Nuk faturohet më.`) && status.mutate({ clientId: r.client_id, status: 'ended' })} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-warn-700">
                      <Square className="h-4 w-4" />
                    </button>
                  )}
                  {onBilling && r.contract && (
                    <button type="button" title="Faturat e këtij klienti" aria-label="Faturat" onClick={() => onBilling(r.client_id)} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-brand-600">
                      <Receipt className="h-4 w-4" />
                    </button>
                  )}
                  <Button size="sm" variant={r.contract ? 'secondary' : 'primary'} onClick={() => setEdit({ clientId: r.client_id, name: r.client_name, contract: r.contract })}>
                    {r.contract ? 'Ndrysho' : 'Shto kontratë'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {status.error && <p className="text-sm text-warn-700">{(status.error as Error).message}</p>}
      <ContractDialog value={edit} onClose={() => setEdit(null)} />
    </div>
  )
}

export function ContractDialog({ value, onClose }: { value: { clientId: string; name: string; contract: Contract | null } | null; onClose: () => void }) {
  const qc = useQueryClient()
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
      status: c?.status ?? (c && !c.active ? 'suspended' : 'active'),
      note: c?.note ?? '',
    })
    setItems((c?.items ?? []).map((i) => ({ ...i, price: i.price ? formatDecimal(i.price, 2) : '' })))
  }, [value])
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['acc-contracts'] })
    void qc.invalidateQueries({ queryKey: ['acc-client-contract'] })
    void qc.invalidateQueries({ queryKey: ['acc-office-billing'] })
    void qc.invalidateQueries({ queryKey: ['acc-office-overview'] })
  }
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
      refresh()
      onClose()
    },
  })
  const del = useMutation({ mutationFn: () => deleteContract(value!.clientId), onSuccess: () => (refresh(), onClose()) })
  return (
    <Dialog
      open={Boolean(value)}
      onClose={onClose}
      title={`Kontrata – ${value?.name ?? ''}`}
      width="md:max-w-[600px]"
      footer={
        <div className="flex flex-wrap justify-between gap-2">
          <div>
            {value?.contract && (
              <Button variant="secondary" loading={del.isPending} onClick={() => confirm('Ta fshij kontratën? Faturat e lëshuara mbeten.') && del.mutate()}>
                Fshi
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Anulo
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              Ruaj
            </Button>
          </div>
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
          <Input label="Shënim" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <Select
            label="Statusi (e pezulluar ose e përfunduar nuk faturohet më)"
            value={f.status}
            onChange={(e) => setF({ ...f, status: e.target.value as ContractStatus })}
            options={(Object.keys(CONTRACT_STATUS) as ContractStatus[]).map((k) => ({ value: k, label: CONTRACT_STATUS[k].label }))}
          />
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
          <p className="text-sm text-muted">Shëno shërbimet që përfshihen në tarifë (p.sh. librat, TVSH-ja, pagat) dhe ato që faturohen veçmas me çmimin e tyre (p.sh. deklarata vjetore).</p>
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
