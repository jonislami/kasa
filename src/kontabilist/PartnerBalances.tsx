import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Printer, Scale } from 'lucide-react'
import { Button, Card, DateInput, EmptyState, Select, Tabs } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { formatDay } from '@/features/accounting/api'
import { fetchPartners, type Client } from './api'
import { DailyNotMigrated, fetchPartnerBalances, type OpenDoc, type PartnerBalance } from './daily'
import { downloadSheets } from './xls'

type Side = 'receivable' | 'payable'
const yearStart = (d: string) => `${d.slice(0, 4)}-01-01`

/** Open invoices with due date, total, paid so far (partial payments) and what is left. */
export function OpenDocsTable({ docs, onOpen, indent = false }: { docs: OpenDoc[]; onOpen?: (id: string) => void; indent?: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted">
        <tr>
          <th className={cn('py-1.5 font-medium', indent ? 'pl-12' : 'pl-0')}>Fatura</th>
          <th className="font-medium">Data</th>
          <th className="font-medium">Maturimi</th>
          <th className="text-right font-medium">Totali</th>
          <th className="text-right font-medium">Paguar</th>
          <th className={cn('text-right font-medium', indent && 'pr-5')}>Mbetet</th>
        </tr>
      </thead>
      <tbody>
        {docs.map((x) => (
          <tr key={x.id} className={cn('border-t border-line', onOpen && 'cursor-pointer hover:bg-[#F9FAFB]')} onClick={() => onOpen?.(x.id)}>
            <td className={cn('py-2', indent ? 'pl-12' : 'pl-0')}>{x.doc_no ?? '—'}</td>
            <td className="tabular-nums">{formatDay(x.doc_date)}</td>
            <td className={cn('tabular-nums', x.days > 0 && 'text-warn-700')}>
              {formatDay(x.due_date)}
              {x.days > 0 && <span className="text-xs"> · {x.days} ditë vonesë</span>}
            </td>
            <td className="text-right tabular-nums text-muted">{formatEUR(x.total)}</td>
            <td className="text-right tabular-nums">{x.paid ? formatEUR(x.paid) : '—'}</td>
            <td className={cn('text-right font-medium tabular-nums', indent && 'pr-5')}>{formatEUR(x.open)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * Saldot e partnerëve për një periudhë: for every customer (what they owe us) or supplier (what we owe them) – or for
 * one – the balance at the start, invoiced, credit notes, paid (partial payments included), the balance at the end
 * and what of it is overdue, with the open invoices and their due dates.
 */
export function PartnerBalancesReport({ client, onOpenDoc }: { client: Client; onOpenDoc: (id: string) => void }) {
  const today = kosovoDateISO()
  const [side, setSide] = useState<Side>('receivable')
  const [range, setRange] = useState({ from: yearStart(today), to: today })
  const [partner, setPartner] = useState('')
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)
  const partners = useQuery({ queryKey: ['client', client.id, 'partners'], queryFn: () => fetchPartners(client.id) })
  const bal = useQuery({
    queryKey: ['client', client.id, 'partner-balances', side, range.from, range.to, partner],
    queryFn: () => fetchPartnerBalances(client.id, side, range.from, range.to, partner || null),
    enabled: range.from <= range.to,
    retry: false,
  })
  useEffect(() => setPartner(''), [side])
  useEffect(() => {
    if (!printing) return
    const t = setTimeout(() => {
      window.print()
      setPrinting(false)
    }, 80)
    return () => clearTimeout(t)
  }, [printing])

  const list = bal.data ?? []
  const sum = useMemo(
    () =>
      list.reduce(
        (a, p) => ({ opening: a.opening + p.opening, invoiced: a.invoiced + p.invoiced, credited: a.credited + p.credited, paid: a.paid + p.paid, closing: a.closing + p.closing, overdue: a.overdue + p.overdue }),
        { opening: 0, invoiced: 0, credited: 0, paid: 0, closing: 0, overdue: 0 },
      ),
    [list],
  )
  const options = (partners.data ?? []).filter((p) => (side === 'receivable' ? p.role !== 'supplier' : p.role !== 'customer'))
  const who = side === 'receivable' ? 'Klientët' : 'Furnitorët'
  const title = `Saldot e ${side === 'receivable' ? 'klientëve – sa na kanë borxh' : 'furnitorëve – sa u kemi borxh'}`

  const xlsx = () =>
    downloadSheets(`saldot-${side === 'receivable' ? 'kliente' : 'furnitore'}-${range.from}-${range.to}.xlsx`, [
      {
        name: 'Saldot',
        title: `${client.name} · ${title} · ${formatDay(range.from)} – ${formatDay(range.to)}`,
        columns: ['Partneri', 'NUI', 'Saldo fillestare', 'Faturuar', 'Kreditore', 'Paguar', 'Saldo në fund', 'Me vonesë'],
        rows: list.map((p) => [p.name, p.nui, p.opening, p.invoiced, p.credited, p.paid, p.closing, p.overdue]),
      },
      {
        name: 'Faturat e hapura',
        columns: ['Partneri', 'Fatura', 'Data', 'Maturimi', 'Totali', 'Paguar', 'Mbetet', 'Ditë vonesë'],
        rows: list.flatMap((p) => p.open_docs.map((x) => [p.name, x.doc_no, x.doc_date, x.due_date, x.total, x.paid, x.open, x.days || null])),
      },
    ])

  const table = (print: boolean) => (
    <table className="w-full text-sm">
      <thead className={cn('text-left text-muted', !print && 'bg-[#F9FAFB]')}>
        <tr>
          <th className={cn('py-2', print ? 'pl-0' : 'pl-5')}>{side === 'receivable' ? 'Klienti' : 'Furnitori'}</th>
          <th className="text-right">Saldo fillestare</th>
          <th className="text-right">Faturuar</th>
          <th className="hidden text-right lg:table-cell">Kreditore</th>
          <th className="text-right">Paguar</th>
          <th className="text-right">Saldo në fund</th>
          <th className={cn('text-right', print ? 'pr-0' : 'pr-5')}>Me vonesë</th>
        </tr>
      </thead>
      <tbody>
        {list.map((p: PartnerBalance) => {
          const key = p.partner_id ?? p.name
          const open = openRow === key || print
          return (
            <PartnerRows key={key} p={p} open={open} print={print} onToggle={() => setOpenRow(openRow === key ? null : key)} onOpenDoc={onOpenDoc} />
          )
        })}
      </tbody>
      <tfoot>
        <tr className="border-t-2 border-ink font-semibold">
          <td className={cn('py-2.5', print ? 'pl-0' : 'pl-5')}>Gjithsej ({list.length})</td>
          <td className="text-right tabular-nums">{formatEUR(sum.opening)}</td>
          <td className="text-right tabular-nums">{formatEUR(sum.invoiced)}</td>
          <td className="hidden text-right tabular-nums lg:table-cell">{formatEUR(sum.credited)}</td>
          <td className="text-right tabular-nums">{formatEUR(sum.paid)}</td>
          <td className="text-right tabular-nums">{formatEUR(sum.closing)}</td>
          <td className={cn('text-right tabular-nums text-warn-700', print ? 'pr-0' : 'pr-5')}>{formatEUR(sum.overdue)}</td>
        </tr>
      </tfoot>
    </table>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          value={side}
          onChange={setSide}
          options={[
            { value: 'receivable', label: 'Klientët (na kanë borxh)' },
            { value: 'payable', label: 'Furnitorët (u kemi borxh)' },
          ]}
        />
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label="Nga" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value || range.from })} />
          <DateInput label="Deri" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value || range.to })} />
          <Select
            label={side === 'receivable' ? 'Klienti' : 'Furnitori'}
            value={partner}
            onChange={(e) => setPartner(e.target.value)}
            options={[{ value: '', label: `${who} – të gjithë` }, ...options.map((p) => ({ value: p.id, label: p.name }))]}
          />
          <Button variant="secondary" onClick={() => void xlsx()} disabled={!list.length}>
            Excel
          </Button>
          <Button variant="secondary" onClick={() => setPrinting(true)} disabled={!list.length}>
            <Printer className="h-4 w-4" /> Printo / PDF
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(
          [
            ['Saldo fillestare', sum.opening],
            ['Faturuar në periudhë', sum.invoiced - sum.credited],
            ['Paguar në periudhë', sum.paid],
            [side === 'receivable' ? 'Na kanë borxh në fund' : 'U kemi borxh në fund', sum.closing],
          ] as const
        ).map(([l, v], i) => (
          <Card key={l} className={cn('p-4', i === 3 && 'border-brand-600/30 bg-brand-100/40')}>
            <div className="text-sm text-muted">{l}</div>
            <div className="text-[20px] font-semibold tracking-[-0.015em] tabular-nums">{bal.data ? formatEUR(v) : '…'}</div>
          </Card>
        ))}
      </div>

      <Card className="overflow-x-auto">
        {bal.error ? (
          <p className={cn('px-5 py-8 text-sm', bal.error instanceof DailyNotMigrated ? 'text-amber-700' : 'text-warn-700')}>{(bal.error as Error).message}</p>
        ) : !bal.data ? (
          <p className="py-10 text-center text-muted">{range.from > range.to ? 'Data "Nga" është pas datës "Deri".' : 'Duke llogaritur…'}</p>
        ) : !list.length ? (
          <EmptyState icon={<Scale className="h-6 w-6" />} title="Asnjë lëvizje në këtë periudhë" text="Nuk ka fatura, pagesa ose saldo të hapur për këtë zgjedhje." />
        ) : (
          table(false)
        )}
      </Card>

      {printing &&
        createPortal(
          <div className="print-root print-a4 hidden bg-white p-2 text-[11px] text-black">
            <div className="mb-1">{client.name}{client.nui && ` · NUI ${client.nui}`}</div>
            <h1 className="text-[17px] font-semibold">{title}</h1>
            <div className="mb-3">
              {formatDay(range.from)} – {formatDay(range.to)}
            </div>
            {table(true)}
          </div>,
          document.body,
        )}
    </div>
  )
}

function PartnerRows({ p, open, print, onToggle, onOpenDoc }: { p: PartnerBalance; open: boolean; print: boolean; onToggle: () => void; onOpenDoc: (id: string) => void }) {
  return (
    <>
      <tr className={cn('border-t border-line', !print && 'cursor-pointer hover:bg-[#F9FAFB]')} onClick={print ? undefined : onToggle}>
        <td className={cn('py-2.5', print ? 'pl-0' : 'pl-5')}>
          <div className="flex items-center gap-2">
            {!print && (p.open_docs.length ? open ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" /> : <span className="w-4" />)}
            <div>
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted">
                {p.nui ? `NUI ${p.nui} · ` : ''}
                {p.docs} fatura në periudhë{p.open_docs.length ? ` · ${p.open_docs.length} të hapura` : ''}
              </div>
            </div>
          </div>
        </td>
        <td className="text-right tabular-nums">{formatEUR(p.opening)}</td>
        <td className="text-right tabular-nums">{formatEUR(p.invoiced)}</td>
        <td className="hidden text-right tabular-nums lg:table-cell">{p.credited ? formatEUR(p.credited) : '—'}</td>
        <td className="text-right tabular-nums">{formatEUR(p.paid)}</td>
        <td className="text-right font-semibold tabular-nums">{formatEUR(p.closing)}</td>
        <td className={cn('text-right tabular-nums', p.overdue > 0 ? 'text-warn-700' : 'text-muted', print ? 'pr-0' : 'pr-5')}>{p.overdue ? formatEUR(p.overdue) : '—'}</td>
      </tr>
      {open && p.open_docs.length > 0 && (
        <tr>
          <td colSpan={7} className="pb-2">
            <OpenDocsTable docs={p.open_docs} onOpen={print ? undefined : onOpenDoc} indent={!print} />
          </td>
        </tr>
      )}
    </>
  )
}

/** The open invoices of one partner at the end of the statement's period (card "Kartela"). */
export function PartnerOpenDocs({ clientId, partnerId, role, from, to }: { clientId: string; partnerId: string; role: 'customer' | 'supplier' | 'both'; from: string; to: string }) {
  const sides: Side[] = role === 'both' ? ['receivable', 'payable'] : role === 'supplier' ? ['payable'] : ['receivable']
  const q = useQuery({
    queryKey: ['client', clientId, 'partner-balances', 'one', partnerId, from, to],
    queryFn: async () => (await Promise.all(sides.map((s) => fetchPartnerBalances(clientId, s, from, to, partnerId)))).flat(),
    retry: false,
  })
  const docs = (q.data ?? []).flatMap((p) => p.open_docs)
  if (!docs.length) return null
  const overdue = (q.data ?? []).reduce((a, p) => a + p.overdue, 0)
  return (
    <section className="mt-4">
      <h3 className="mb-1 font-semibold">
        Faturat e hapura më {formatDay(to)}
        {overdue > 0 && <span className="ml-2 text-sm font-normal text-warn-700">me vonesë {formatEUR(overdue)}</span>}
      </h3>
      <OpenDocsTable docs={docs} />
    </section>
  )
}
