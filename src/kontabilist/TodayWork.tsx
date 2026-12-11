import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CalendarClock, FileWarning } from 'lucide-react'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { formatDay, monthName } from '@/features/accounting/api'
import { DataTable, Segments, type Column } from './DataTable'
import { DueText } from './ClientsPage'
import { DEADLINE_LABEL, fetchVehicleAlerts } from './daily'
import { fetchTodayWork } from './today'
import { fetchCalendar, FILING_LABELS } from './vat'
import { fetchRequests, fetchTasks } from './work'

type Kind = 'receivable' | 'payable' | 'deadline' | 'task' | 'request' | 'check'
type Filter = 'all' | 'receivable' | 'payable' | 'week' | 'check'

interface Item {
  id: string
  kind: Kind
  client_id: string | null
  client: string
  title: string
  sub?: string
  workers: string[]
  due: string | null
  amount?: number
  late?: boolean
  action: { label: string; to: string }
}

const KIND_LABEL: Record<Kind, string> = { receivable: 'Arkëtim', payable: 'Pagesë', deadline: 'Afat', task: 'Detyrë', request: 'Dokument', check: 'Kontroll' }
const KIND_DOT: Record<Kind, string> = { receivable: 'bg-brand-600', payable: 'bg-[#7C3AED]', deadline: 'bg-[#D97706]', task: 'bg-[#0EA5E9]', request: 'bg-[#64748B]', check: 'bg-warn-700' }

const plusDays = (iso: string, d: number) => {
  const x = new Date(iso + 'T12:00:00')
  x.setDate(x.getDate() + d)
  return x.toISOString().slice(0, 10)
}

/**
 * "Puna e sotme": four clickable totals (to collect, to pay, deadlines this week, documents to check) and one list
 * of what to do – company, task, responsible worker, deadline and the action that does it. On the start page it
 * covers every company the member sees; on a company's panel only that company.
 */
export function TodayWork({ clientId, admin = true }: { clientId?: string; admin?: boolean }) {
  const navigate = useNavigate()
  const today = kosovoDateISO()
  const weekEnd = plusDays(today, 7)
  const [filter, setFilter] = useState<Filter>('all')
  const [company, setCompany] = useState('')
  const [worker, setWorker] = useState('')

  const work = useQuery({ queryKey: ['acc-today', today], queryFn: fetchTodayWork, retry: false, staleTime: 30_000 })
  const cal = useQuery({ queryKey: ['calendar', 'all', today], queryFn: () => fetchCalendar(plusDays(today, -60), plusDays(today, 30)) })
  const tasks = useQuery({ queryKey: ['acc-tasks', clientId || admin ? 'all' : 'mine', clientId ?? null, false], queryFn: () => fetchTasks(clientId || admin ? 'all' : 'mine', clientId), retry: false })
  const requests = useQuery({ queryKey: ['acc-requests', 'requested', clientId ?? null], queryFn: () => fetchRequests('requested', clientId), retry: false })
  const vehicles = useQuery({ queryKey: ['acc-vehicle-alerts', 7], queryFn: () => fetchVehicleAlerts(7), retry: false, staleTime: 5 * 60_000 })

  const w = work.data
  const names = useMemo(() => new Map((w?.clients ?? []).map((c) => [c.id, c.name])), [w])
  const workersOf = useMemo(() => new Map((w?.clients ?? []).map((c) => [c.id, c.workers])), [w])
  const base = (id: string) => `/klient/${id}`

  const items = useMemo(() => {
    const out: Item[] = []
    const who = (id: string | null) => (id ? workersOf.get(id) ?? [] : [])
    for (const d of w?.due ?? []) {
      const sale = d.kind === 'sale'
      out.push({
        id: `due-${d.kind}-${d.client_id}`,
        kind: sale ? 'receivable' : 'payable',
        client_id: d.client_id,
        client: names.get(d.client_id) ?? '—',
        title: sale ? `Arkëto ${d.count} ${d.count === 1 ? 'faturë' : 'fatura'} nga klientët` : `Paguaj ${d.count} ${d.count === 1 ? 'faturë' : 'fatura'} të furnitorëve`,
        sub: d.late_count ? `${d.late_count} me vonesë · ${formatEUR(d.late_amount)}` : 'brenda afatit',
        workers: who(d.client_id),
        due: d.first_due,
        amount: d.amount,
        late: d.late_count > 0,
        action: { label: sale ? 'Arkëto' : 'Paguaj', to: `${base(d.client_id)}/borxhet${sale ? '' : '?side=payable'}` },
      })
    }
    for (const c of w?.checks ?? []) {
      out.push({
        id: `check-${c.doc_id}`,
        kind: 'check',
        client_id: c.client_id,
        client: names.get(c.client_id) ?? '—',
        title: c.issue === 'nui' ? 'Faturës së blerjes i mungon NUI i furnitorit' : 'Faturës së blerjes i mungon numri',
        sub: [c.doc_no && `nr. ${c.doc_no}`, c.partner_name, formatDay(c.doc_date), formatEUR(c.total)].filter(Boolean).join(' · '),
        workers: who(c.client_id),
        due: c.due,
        action: { label: c.issue === 'nui' ? 'Plotëso NUI' : 'Plotëso numrin', to: `${base(c.client_id)}/blerjet?fix=${c.issue}&doc=${c.doc_id}&back=1` },
      })
    }
    for (const d of cal.data ?? []) {
      if (!(d.status === 'open' || d.status === 'draft') || d.due > weekEnd) continue
      out.push({
        id: `cal-${d.client_id}-${d.kind}-${d.period}`,
        kind: 'deadline',
        client_id: d.client_id,
        client: d.client,
        title: `${FILING_LABELS[d.kind]} ${d.kind === 'income_annual' ? d.period.slice(0, 4) : monthName(d.period)}`,
        sub: d.status === 'draft' ? 'e përgatitur, pa dorëzuar' : d.amount != null ? `për pagesë ${formatEUR(d.amount)}` : undefined,
        workers: who(d.client_id),
        due: d.due,
        late: d.due < today,
        action: { label: 'Përgatit', to: `${base(d.client_id)}/${d.kind === 'vat' ? 'tvsh' : d.kind === 'payroll' ? 'pagat' : 'tatimet'}` },
      })
    }
    for (const v of vehicles.data ?? []) {
      const late = v.what === 'service_km' ? (v.km_left ?? 0) <= 0 : Boolean(v.due && v.due < today)
      out.push({
        id: `veh-${v.vehicle_id}-${v.what}`,
        kind: 'deadline',
        client_id: v.client_id,
        client: v.client_name,
        title: `${DEADLINE_LABEL[v.what]} i automjetit ${v.plate}`,
        sub: v.name || undefined,
        workers: who(v.client_id),
        due: v.due,
        late,
        action: { label: 'Hap', to: `${base(v.client_id)}/automjetet` },
      })
    }
    for (const t of tasks.data ?? []) {
      if (t.status === 'done' || (t.due_date && t.due_date > weekEnd)) continue
      out.push({
        id: `task-${t.id}`,
        kind: 'task',
        client_id: t.client_id,
        client: t.client_name ?? 'Zyra',
        title: t.title,
        sub: t.priority === 'high' ? 'prioritet i lartë' : t.status === 'doing' ? 'në punë' : undefined,
        workers: t.assigned_name ? [t.assigned_name] : who(t.client_id),
        due: t.due_date,
        late: Boolean(t.due_date && t.due_date < today),
        action: { label: 'Hap detyrën', to: t.client_id ? `${base(t.client_id)}/zyra` : '/puna' },
      })
    }
    for (const r of requests.data ?? []) {
      if (r.due_date && r.due_date > weekEnd) continue
      out.push({
        id: `req-${r.id}`,
        kind: 'request',
        client_id: r.client_id,
        client: r.client_name,
        title: `Në pritje nga klienti: ${r.title}`,
        sub: r.reminders ? `kujtuar ${r.reminders} herë` : undefined,
        workers: r.requested_by_name ? [r.requested_by_name] : who(r.client_id),
        due: r.due_date,
        late: Boolean(r.due_date && r.due_date < today),
        action: { label: 'Kujto klientin', to: `${base(r.client_id)}/zyra` },
      })
    }
    return out
      .filter((i) => !clientId || i.client_id === clientId)
      .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.client.localeCompare(b.client))
  }, [w, cal.data, tasks.data, requests.data, vehicles.data, names, workersOf, clientId, today, weekEnd])

  const inWeek = (i: Item) => i.kind !== 'check' && Boolean(i.due && i.due <= weekEnd)
  const companies = useMemo(() => [...new Map(items.filter((i) => i.client_id).map((i) => [i.client_id!, i.client])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [items])
  const workers = useMemo(() => [...new Set(items.flatMap((i) => i.workers))].sort(), [items])
  const rows = items.filter(
    (i) =>
      (filter === 'all' || (filter === 'week' ? inWeek(i) : i.kind === filter)) &&
      (!company || i.client_id === company) &&
      (!worker || (worker === '-' ? i.workers.length === 0 : i.workers.includes(worker))),
  )

  // the totals follow the company filter; on a company's panel only that company counts
  const scoped = (id: string) => (!clientId || id === clientId) && (!company || id === company)
  const sumDue = (kind: 'sale' | 'purchase') => (w?.due ?? []).filter((d) => d.kind === kind && scoped(d.client_id))
  const whole = !clientId && !company
  const recv = whole ? w?.receivable : null
  const pay = whole ? w?.payable : null
  const recvWeek = sumDue('sale').reduce((s, d) => s + d.amount, 0)
  const payWeek = sumDue('purchase').reduce((s, d) => s + d.amount, 0)
  const scopedItems = items.filter((i) => !company || i.client_id === company)

  const tiles: { key: Filter; label: string; value: string; sub: string; icon: typeof AlertTriangle; warn?: boolean; hidden?: boolean }[] = [
    {
      key: 'receivable',
      label: 'Për arkëtim',
      value: formatEUR(recv ? recv.total : recvWeek),
      sub: recv ? (recv.overdue > 0.005 ? `${formatEUR(recv.overdue)} me vonesë` : 'asgjë me vonesë') : 'afati deri në 7 ditë',
      icon: ArrowDownLeft,
      warn: Boolean(recv && recv.overdue > 0.005),
      hidden: Boolean(w && !w.can.receivable),
    },
    {
      key: 'payable',
      label: 'Për pagesë',
      value: formatEUR(pay ? pay.total : payWeek),
      sub: pay ? (pay.overdue > 0.005 ? `${formatEUR(pay.overdue)} me vonesë` : 'asgjë me vonesë') : 'afati deri në 7 ditë',
      icon: ArrowUpRight,
      warn: Boolean(pay && pay.overdue > 0.005),
      hidden: Boolean(w && !w.can.payable),
    },
    {
      key: 'week',
      label: 'Afate këtë javë',
      value: String(scopedItems.filter(inWeek).length),
      sub: (() => {
        const late = scopedItems.filter((i) => inWeek(i) && i.late).length
        return late ? `${late} kanë kaluar afatin` : `deri ${formatDay(weekEnd)}`
      })(),
      icon: CalendarClock,
      warn: scopedItems.some((i) => inWeek(i) && i.late),
    },
    {
      key: 'check',
      label: 'Dokumente për kontroll',
      value: String(scopedItems.filter((i) => i.kind === 'check').length),
      sub: 'pa NUI ose pa numër',
      icon: FileWarning,
      warn: scopedItems.some((i) => i.kind === 'check'),
      hidden: Boolean(w && !w.can.checks),
    },
  ]

  const loading = work.isLoading || cal.isLoading || tasks.isLoading
  const columns: Column<Item>[] = [
    ...(!clientId
      ? [
          {
            id: 'client',
            label: 'Kompania',
            width: 200,
            text: (i: Item) => i.client,
            sort: (i: Item) => i.client.toLowerCase(),
            render: (i: Item) => <span className="block truncate font-medium">{i.client}</span>,
          },
        ]
      : []),
    {
      id: 'task',
      label: 'Detyra',
      fixed: true,
      width: 360,
      text: (i) => `${KIND_LABEL[i.kind]} ${i.title} ${i.sub ?? ''}`,
      sort: (i) => i.title,
      render: (i) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn('h-2 w-2 shrink-0 rounded-full', KIND_DOT[i.kind])} title={KIND_LABEL[i.kind]} />
          <span className="min-w-0">
            <span className="block truncate">{i.title}</span>
            {i.sub && <span className="block truncate text-[12px] text-muted">{i.sub}</span>}
          </span>
        </span>
      ),
    },
    { id: 'worker', label: 'Përgjegjës', width: 150, text: (i) => i.workers.join(', '), render: (i) => <span className="block truncate text-muted">{i.workers.join(', ') || '—'}</span> },
    { id: 'amount', label: 'Shuma', width: 110, hidden: true, money: (i) => i.amount ?? 0, render: (i) => (i.amount != null ? formatEUR(i.amount) : '') },
    { id: 'due', label: 'Afati', width: 110, sort: (i) => i.due ?? '9999', text: (i) => (i.due ? formatDay(i.due) : ''), render: (i) => (i.due ? <DueText today={today} due={i.due} /> : <span className="text-[12px] text-muted">pa afat</span>) },
    {
      id: 'action',
      label: 'Veprimi',
      width: 150,
      fixed: true,
      text: (i) => i.action.label,
      render: (i) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            navigate(i.action.to)
          }}
          className={cn('inline-flex h-7 items-center rounded-ctl px-2.5 text-[12px] font-semibold', i.kind === 'check' || i.late ? 'bg-brand-600 text-white hover:bg-brand-800' : 'border border-field bg-white text-ink hover:bg-[#F7F8FA]')}
        >
          {i.action.label}
        </button>
      ),
    },
  ]

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-ink">Puna e sotme</h2>
        <span className="text-[13px] text-muted">{formatDay(today)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-4">
        {tiles
          .filter((t) => !t.hidden)
          .map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(filter === t.key ? 'all' : t.key)}
              aria-pressed={filter === t.key}
              className={cn('flex flex-col items-start gap-1 rounded-card border bg-white px-3.5 py-3 text-left transition-colors', filter === t.key ? 'border-brand-600 ring-2 ring-brand-600/20' : 'border-line hover:border-field')}
            >
              <span className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">
                <t.icon className="h-3.5 w-3.5" /> {t.label}
              </span>
              <span className="text-[22px] font-semibold tabular-nums leading-tight text-ink">{loading && !w ? '…' : t.value}</span>
              <span className={cn('text-[12px]', t.warn ? 'font-semibold text-warn-700' : 'text-muted')}>{t.sub}</span>
            </button>
          ))}
      </div>
      {work.isFetched && !w && <p className="text-[12px] text-muted">Arkëtimet, pagesat dhe kontrolli i dokumenteve shfaqen pasi të ekzekutohet migrimi 0067 në Supabase.</p>}
      <DataTable
        id={clientId ? 'today-work-client' : 'today-work'}
        rows={rows}
        columns={columns}
        rowKey={(i) => i.id}
        onOpen={(i) => navigate(i.action.to)}
        loading={loading}
        error={work.error ? (work.error as Error).message : null}
        empty={filter === 'all' && !company && !worker ? 'Asgjë për sot. Gjithçka është në rregull.' : 'Asgjë me këtë filtër.'}
        exportName={`Puna e sotme ${today}`}
        title="Puna e sotme"
        maxHeight="460px"
        filters={
          <>
            <Segments
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Të gjitha', count: scopedItems.length },
                ...(w?.can.receivable !== false ? [{ value: 'receivable' as const, label: 'Arkëtime' }] : []),
                ...(w?.can.payable !== false ? [{ value: 'payable' as const, label: 'Pagesa' }] : []),
                { value: 'week', label: 'Këtë javë' },
                ...(w?.can.checks !== false ? [{ value: 'check' as const, label: 'Kontroll' }] : []),
              ]}
            />
            {!clientId && companies.length > 1 && (
              <select value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Kompania" className="h-[44px] max-w-[220px] rounded-ctl border border-field bg-white px-2 text-[16px] md:h-8 md:text-[13px]">
                <option value="">Të gjitha kompanitë</option>
                {companies.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            {workers.length > 0 && (
              <select value={worker} onChange={(e) => setWorker(e.target.value)} aria-label="Punëtori" className="h-[44px] max-w-[200px] rounded-ctl border border-field bg-white px-2 text-[16px] md:h-8 md:text-[13px]">
                <option value="">Të gjithë punëtorët</option>
                {workers.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
                <option value="-">Pa përgjegjës</option>
              </select>
            )}
          </>
        }
      />
    </section>
  )
}
