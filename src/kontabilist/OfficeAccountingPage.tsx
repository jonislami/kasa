import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, BookOpen, Landmark, Pencil, Plus, Receipt, Trash2, X } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select } from '@/components/ui'
import { DateInput } from '@/components/ui/DateInput'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { AccountingNotMigrated, formatDay, monthStart } from '@/features/accounting/api'
import { PURCHASE_CATEGORIES, type AccMe } from './api'
import { PasswordDialog, TopShell } from './ClientsPage'
import { ContractsPanel } from './ContractsPanel'
import { BillingPanel, MonthSwitch } from './OfficeBilling'
import { OfficeWorkPanel } from './OfficeWorkPanel'
import {
  deleteOfficeExpense,
  fetchOfficeExpenses,
  fetchOfficeOverview,
  officeSync,
  postOfficeExpenses,
  saveOfficeExpense,
  WORK_STATUS,
  type OfficeExpense,
  type OfficeSync,
} from './work'

type Tab = 'pasqyra' | 'kontratat' | 'punet' | 'faturimi' | 'shpenzimet'
const TABS: [Tab, string][] = [
  ['pasqyra', 'Pasqyra'],
  ['kontratat', 'Kontratat'],
  ['punet', 'Punët e kryera'],
  ['faturimi', 'Faturimi'],
  ['shpenzimet', 'Shpenzimet'],
]

const syncText = (s: OfficeSync) =>
  [
    s.posted && `${s.posted} fatura u regjistruan në librat e zyrës`,
    s.billed && `${s.billed} fatura u lëshuan automatikisht`,
    s.expenses && `${s.expenses} shpenzime periodike u regjistruan`,
    s.matched && `${s.matched} pagesa nga banka u lidhën me faturat`,
    s.review && `${s.review} pagesa bankare presin kontrollin`,
  ]
    .filter(Boolean)
    .join(' · ')

/**
 * Kontabiliteti i zyrës: the office's own books, kept apart from the clients' books. Contracts → work → invoices
 * (each period and each work billed once) → Libri i shitjes, the client's card and the ledger of the office company;
 * bank payments matched to the invoices; supplier invoices and periodic expenses; the month at a glance.
 */
export function OfficeAccountingPage({ me }: { me: AccMe }) {
  const params = useParams<{ tab?: string }>()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const admin = (me.accountant?.role ?? 'admin') === 'admin'
  const tabs = admin ? TABS : TABS.filter(([k]) => k === 'punet')
  const tab: Tab = tabs.some(([k]) => k === params.tab) ? (params.tab as Tab) : tabs[0][0]
  const setTab = (t: Tab) => navigate(`/kontabiliteti/${t}`)
  const [pw, setPw] = useState(false)
  const [month, setMonth] = useState(() => monthStart(kosovoDateISO()))
  const [client, setClient] = useState<string | null>(null)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  // opening the module brings the office's books up to date (posting, automatic billing, expenses, bank)
  const sync = useQuery({ queryKey: ['acc-office-sync'], queryFn: officeSync, enabled: admin, staleTime: 5 * 60_000, retry: (n, e) => !(e instanceof AccountingNotMigrated) && n < 1 })
  useEffect(() => {
    if (!sync.data) return
    setSyncMsg(syncText(sync.data) || null)
    for (const k of ['acc-office-overview', 'acc-office-invoices', 'acc-office-billing']) void qc.invalidateQueries({ queryKey: [k] })
  }, [sync.data, qc])
  const companyId = sync.data?.company_id ?? null
  const notMigrated = sync.error instanceof AccountingNotMigrated

  return (
    <TopShell me={me} onPassword={() => setPw(true)} title="Kontabiliteti i zyrës">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
        {admin && (
          <div className="flex flex-wrap items-center gap-3 rounded-card border border-brand-600/30 bg-brand-100 px-4 py-3 text-sm">
            <BookOpen className="h-5 w-5 shrink-0 text-brand-600" />
            <span className="min-w-0 flex-1 text-ink">
              <b>Librat e zyrës suaj</b> – të ndara nga librat e klientëve. Faturat e lëshuara hyjnë vetë në Librin e shitjes, në kartelën e klientit dhe në kontabilitetin e zyrës.
            </span>
            {companyId && (
              <Link to={`/klient/${companyId}`} className="font-semibold text-brand-600 hover:underline">
                Hap librat e zyrës →
              </Link>
            )}
          </div>
        )}
        {notMigrated && <p className="rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">Moduli kërkon migrimin 0062 në Supabase.</p>}
        {sync.error && !notMigrated && <p className="rounded-ctl bg-warn-100 px-4 py-3 text-sm text-warn-700">{(sync.error as Error).message}</p>}
        {syncMsg && (
          <p className="flex items-start justify-between gap-3 rounded-ctl border border-line bg-white px-4 py-3 text-sm">
            <span>{syncMsg}</span>
            <button type="button" aria-label="Mbyll" onClick={() => setSyncMsg(null)}>
              <X className="h-4 w-4 text-muted" />
            </button>
          </p>
        )}
        {tabs.length > 1 && (
          <div className="flex gap-1 overflow-x-auto border-b border-line">
            {tabs.map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold', tab === k ? 'border-brand-600 text-brand-600' : 'border-transparent text-muted hover:text-ink')}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {tab === 'pasqyra' && <OverviewPanel month={month} onMonth={setMonth} companyId={companyId} onTab={setTab} />}
        {tab === 'kontratat' && (
          <ContractsPanel
            onBilling={(id) => {
              setClient(id)
              setTab('faturimi')
            }}
          />
        )}
        {tab === 'punet' && <OfficeWorkPanel admin={admin} month={month} onMonth={setMonth} />}
        {tab === 'faturimi' && <BillingPanel month={month} onMonth={setMonth} clientId={client} onClient={setClient} companyId={companyId} />}
        {tab === 'shpenzimet' && <ExpensesPanel month={month} onMonth={setMonth} companyId={companyId} />}
      </div>
      <PasswordDialog open={pw} onClose={() => setPw(false)} />
    </TopShell>
  )
}

function Kpi({ label, value, sub, tone }: { label: string; value: number; sub?: ReactNode; tone?: 'warn' | 'amber' | 'success' }) {
  return (
    <Card className="p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className={cn('mt-1 text-[22px] font-semibold tracking-[-0.015em] tabular-nums', tone === 'warn' && 'text-warn-700', tone === 'amber' && 'text-amber-700', tone === 'success' && 'text-brand-600')}>{formatEUR(value)}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </Card>
  )
}

function OverviewPanel({ month, onMonth, companyId, onTab }: { month: string; onMonth: (m: string) => void; companyId: string | null; onTab: (t: Tab) => void }) {
  const ov = useQuery({ queryKey: ['acc-office-overview', month], queryFn: () => fetchOfficeOverview(month) })
  const o = ov.data
  return (
    <div className="flex flex-col gap-4">
      <MonthSwitch month={month} onChange={onMonth} />
      {ov.isLoading ? (
        <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
      ) : ov.error ? (
        <p className="text-sm text-warn-700">{ov.error instanceof AccountingNotMigrated ? 'Moduli kërkon migrimin 0062 në Supabase.' : (ov.error as Error).message}</p>
      ) : o ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Faturuar" value={o.billed} sub={`${o.invoices} fatura`} />
            <Kpi label="Arkëtuar" value={o.collected} tone="success" sub="pagesat e muajit" />
            <Kpi label="Për t’u arkëtuar" value={o.to_collect} tone={o.overdue > 0 ? 'warn' : undefined} sub={o.overdue > 0 ? `${formatEUR(o.overdue)} me afat të kaluar` : 'të gjitha faturat e hapura'} />
            <Kpi label="Shpenzimet" value={o.expenses} sub={o.expenses_open > 0 ? `${formatEUR(o.expenses_open)} pa paguar` : 'të muajit'} />
            <Kpi label="Fitimi i muajit" value={Math.round((o.billed - o.expenses) * 100) / 100} tone={o.billed - o.expenses < 0 ? 'warn' : undefined} sub="faturuar − shpenzime" />
          </div>
          {(o.bank_review > 0 || o.not_posted > 0) && (
            <div className="flex flex-wrap items-center gap-3 rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="flex-1">
                {[o.bank_review > 0 && `${o.bank_review} pagesa nga ekstrakti bankar nuk u lidhën vetë me një faturë – kontrolloji.`, o.not_posted > 0 && `${o.not_posted} fatura nuk janë regjistruar ende në libra.`].filter(Boolean).join(' ')}
              </span>
              {o.bank_review > 0 && companyId && (
                <Link to={`/klient/${companyId}/banka`} className="font-semibold hover:underline">
                  <Landmark className="mr-1 inline h-4 w-4" />
                  Kontrollo te Banka
                </Link>
              )}
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-3">
                <h3 className="font-semibold">Për t’u faturuar</h3>
                <Button size="sm" variant="secondary" onClick={() => onTab('faturimi')}>
                  <Receipt className="h-4 w-4" /> Faturimi
                </Button>
              </div>
              {o.to_bill.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted">Asgjë për t’u faturuar këtë muaj.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {o.to_bill.map((r) => (
                    <li key={r.client_id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{r.client_name}</div>
                        <div className="text-xs text-muted">
                          {[r.fee > 0 && `tarifa ${formatEUR(r.fee)}`, r.works > 0 && `${r.works} punë shtesë`, `data ${formatDay(r.bill_date)}`].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <span className="font-semibold tabular-nums">{formatEUR(r.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {o.auto_billing && <p className="border-t border-line px-5 py-2 text-xs text-muted">Faturimi automatik është i ndezur: faturat lëshohen vetë në datën e faturimit.</p>}
            </Card>
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-3">
                <h3 className="font-semibold">Punë që presin faturimin</h3>
                <Button size="sm" variant="secondary" onClick={() => onTab('punet')}>
                  Punët
                </Button>
              </div>
              {o.work_waiting.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted">Asnjë punë pa faturuar.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {o.work_waiting.map((w) => (
                    <li key={w.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{w.service}</div>
                        <div className="truncate text-xs text-muted">
                          {w.client_name} · {formatDay(w.work_date)}
                        </div>
                      </div>
                      <Badge tone={WORK_STATUS[w.status].tone}>{WORK_STATUS[w.status].label}</Badge>
                      <span className="font-semibold tabular-nums">{formatEUR(w.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="overflow-hidden">
              <div className="border-b border-line px-5 py-3">
                <h3 className="font-semibold">Klientët me borxh</h3>
              </div>
              {o.debtors.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted">Asnjë faturë e papaguar.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {o.debtors.map((d) => (
                    <li key={d.partner_id ?? d.name} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{d.name}</div>
                        {d.overdue != null && d.overdue > 0 && <div className="text-xs text-warn-700">{formatEUR(d.overdue)} me afat të kaluar</div>}
                      </div>
                      <span className="font-semibold tabular-nums">{formatEUR(d.open)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {companyId && (
                <Link to={`/klient/${companyId}/borxhet`} className="block border-t border-line px-5 py-2 text-xs font-semibold text-brand-600 hover:underline">
                  Kartelat e klientëve →
                </Link>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  )
}

const categoryLabel = (c: string) => PURCHASE_CATEGORIES.find((x) => x.value === c)?.label ?? c

/** Shpenzimet e zyrës: periodic expenses (rent, internet, software…) entered once and booked every month; supplier invoices go in the office's Blerjet. */
function ExpensesPanel({ month, onMonth, companyId }: { month: string; onMonth: (m: string) => void; companyId: string | null }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['acc-office-expenses'], queryFn: fetchOfficeExpenses })
  const [edit, setEdit] = useState<Partial<OfficeExpense> | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const refresh = () => {
    for (const k of ['acc-office-expenses', 'acc-office-overview']) void qc.invalidateQueries({ queryKey: [k] })
  }
  const post = useMutation({
    mutationFn: () => postOfficeExpenses(month),
    onSuccess: (n) => (setMsg(n ? `U regjistruan ${n} shpenzime në Blerjet e zyrës.` : 'Shpenzimet e këtij muaji janë regjistruar tashmë.'), refresh()),
    onError: (e) => setMsg((e as Error).message),
  })
  const del = useMutation({ mutationFn: deleteOfficeExpense, onSuccess: refresh, onError: (e) => setMsg((e as Error).message) })
  const rows = list.data ?? []
  const monthly = rows.filter((e) => e.active).reduce((a, e) => a + e.amount, 0)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthSwitch month={month} onChange={onMonth} />
        <div className="flex flex-wrap gap-2">
          {companyId && (
            <Link to={`/klient/${companyId}/blerjet`}>
              <Button variant="secondary">Faturat e furnitorëve</Button>
            </Link>
          )}
          <Button variant="secondary" disabled={!rows.some((e) => e.active)} loading={post.isPending} onClick={() => post.mutate()}>
            Regjistro për muajin
          </Button>
          <Button onClick={() => setEdit({ vat_rate: 0, day: 1, category: 'rent', start_date: month, active: true })}>
            <Plus className="h-4 w-4" /> Shpenzim periodik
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
      <p className="text-sm text-muted">
        Shpenzimet periodike regjistrohen vetë çdo muaj në datën e caktuar (si faturë blerjeje në librat e zyrës, një herë për muaj). Faturat e tjera të furnitorëve i shton te “Faturat e furnitorëve”.
      </p>
      <Card className="overflow-hidden">
        {list.isLoading ? (
          <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
        ) : list.error ? (
          <p className="p-5 text-sm text-warn-700">{list.error instanceof AccountingNotMigrated ? 'Moduli kërkon migrimin 0062 në Supabase.' : (list.error as Error).message}</p>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Receipt className="h-6 w-6" />} title="Asnjë shpenzim periodik" text="Shto qiranë, internetin, programet ose shpenzime të tjera që përsëriten çdo muaj." />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((e) => (
              <li key={e.id} className={cn('flex flex-wrap items-center gap-3 px-5 py-3', !e.active && 'opacity-60')}>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {e.description} <span className="font-normal text-muted">· {e.supplier}</span>
                  </div>
                  <div className="text-xs text-muted">
                    {[categoryLabel(e.category), `çdo muaj më ${e.day}`, `nga ${formatDay(e.start_date)}`, e.end_date && `deri ${formatDay(e.end_date)}`, e.vat_rate ? `TVSH ${e.vat_rate}%` : 'pa TVSH', e.last_doc && `e fundit ${formatDay(e.last_doc)}`].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {!e.active && <Badge tone="neutral">Joaktiv</Badge>}
                <span className="font-semibold tabular-nums">{formatEUR(e.amount)}</span>
                <button type="button" aria-label="Ndrysho" onClick={() => setEdit(e)} className="flex h-9 w-9 items-center justify-center rounded-ctl border border-line text-muted hover:text-brand-600">
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" aria-label="Fshi" onClick={() => confirm(`Ta fshij shpenzimin “${e.description}”? Faturat e regjistruara mbeten në libra.`) && del.mutate(e.id)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && (
          <div className="flex justify-between border-t border-line px-5 py-3 text-sm">
            <span className="text-muted">Gjithsej në muaj (aktive)</span>
            <span className="font-semibold tabular-nums">{formatEUR(monthly)}</span>
          </div>
        )}
      </Card>
      <ExpenseDialog value={edit} onClose={() => setEdit(null)} onSaved={refresh} />
    </div>
  )
}

function ExpenseDialog({ value, onClose, onSaved }: { value: Partial<OfficeExpense> | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ supplier: '', supplier_nui: '', description: '', category: 'rent', amount: '', vat_rate: 0, day: '1', start_date: '', end_date: '', active: true })
  useEffect(() => {
    if (!value) return
    setF({
      supplier: value.supplier ?? '',
      supplier_nui: value.supplier_nui ?? '',
      description: value.description ?? '',
      category: value.category ?? 'rent',
      amount: value.amount ? formatDecimal(value.amount, 2) : '',
      vat_rate: value.vat_rate ?? 0,
      day: String(value.day ?? 1),
      start_date: value.start_date ?? kosovoDateISO(),
      end_date: value.end_date ?? '',
      active: value.active ?? true,
    })
  }, [value])
  const save = useMutation({
    mutationFn: () =>
      saveOfficeExpense({
        id: value?.id,
        supplier: f.supplier,
        supplier_nui: f.supplier_nui || null,
        description: f.description,
        category: f.category,
        amount: parseDecimal(f.amount) || 0,
        vat_rate: f.vat_rate,
        day: Math.min(28, Math.max(1, Number(f.day) || 1)),
        start_date: f.start_date,
        end_date: f.end_date || null,
        active: f.active,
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
      title={value?.id ? 'Ndrysho shpenzimin' : 'Shpenzim periodik'}
      width="md:max-w-[560px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!f.supplier.trim() || !f.description.trim() || !(parseDecimal(f.amount) > 0) || !f.start_date} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Furnitori" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} />
        <Input label="NUI i furnitorit (opsional)" value={f.supplier_nui} onChange={(e) => setF({ ...f, supplier_nui: e.target.value })} />
        <div className="sm:col-span-2">
          <Input label="Përshkrimi" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <Select label="Kategoria" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} options={PURCHASE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
        <Input label="Shuma me TVSH (€)" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        <Select label="TVSH" value={String(f.vat_rate)} onChange={(e) => setF({ ...f, vat_rate: Number(e.target.value) })} options={[{ value: '0', label: 'Pa TVSH (0%)' }, { value: '18', label: '18%' }, { value: '8', label: '8%' }]} />
        <Input label="Dita e muajit (1–28)" inputMode="numeric" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value.replace(/\D/g, '').slice(0, 2) })} />
        <DateInput label="Nga data" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />
        <DateInput label="Deri më (opsional)" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} />
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Aktiv (regjistrohet çdo muaj)
        </label>
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}
