import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, FileText, Printer, Scale } from 'lucide-react'
import { Button, Card, DateInput, EmptyState, Select, Tabs } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { formatDay } from '@/features/accounting/api'
import { fetchPartners, type Client, type Partner } from './api'
import { StatementDialog } from './PartnersTab'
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
  const [side, setSide] = useState<Side | 'net'>('receivable')
  const [range, setRange] = useState({ from: yearStart(today), to: today })
  const [partner, setPartner] = useState('')
  const [openRow, setOpenRow] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)
  const [card, setCard] = useState<Partner | null>(null)
  const partners = useQuery({ queryKey: ['client', client.id, 'partners'], queryFn: () => fetchPartners(client.id) })
  const openCard = (id: string | null) => setCard((id && partners.data?.find((p) => p.id === id)) || null)
  const bal = useQuery({
    queryKey: ['client', client.id, 'partner-balances', side, range.from, range.to, partner],
    queryFn: () => fetchPartnerBalances(client.id, side as Side, range.from, range.to, partner || null),
    enabled: range.from <= range.to && side !== 'net',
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
            <PartnerRows key={key} p={p} open={open} print={print} onToggle={() => setOpenRow(openRow === key ? null : key)} onOpenDoc={onOpenDoc} onCard={() => openCard(p.partner_id)} />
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

  const tabs = (
    <Tabs
      value={side}
      onChange={setSide}
      options={[
        { value: 'receivable', label: 'Klientët (na kanë borxh)' },
        { value: 'payable', label: 'Furnitorët (u kemi borxh)' },
        { value: 'net', label: 'Klient + furnitor (neto)' },
      ]}
    />
  )
  const cardDialog = <StatementDialog clientId={client.id} partner={card} clientName={client.name} from={range.from} to={range.to} onClose={() => setCard(null)} />
  if (side === 'net')
    return (
      <>
        <NetBalances client={client} tabs={tabs} range={range} setRange={setRange} onCard={openCard} />
        {cardDialog}
      </>
    )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {tabs}
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label="Nga" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value || range.from })} />
          <DateInput label="Deri" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value || range.to })} />
          <Select
            label={side === 'receivable' ? 'Klienti' : 'Furnitori'}
            value={partner}
            onChange={(e) => {
              setPartner(e.target.value)
              // one partner chosen: its card is the report of that partner
              openCard(e.target.value || null)
            }}
            options={[{ value: '', label: `${who} – të gjithë` }, ...options.map((p) => ({ value: p.id, label: p.name }))]}
          />
          {partner && (
            <Button variant="secondary" onClick={() => openCard(partner)}>
              <FileText className="h-4 w-4" /> Kartela / raporti
            </Button>
          )}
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
      {cardDialog}
    </div>
  )
}

function PartnerRows({ p, open, print, onToggle, onOpenDoc, onCard }: { p: PartnerBalance; open: boolean; print: boolean; onToggle: () => void; onOpenDoc: (id: string) => void; onCard: () => void }) {
  return (
    <>
      <tr className={cn('border-t border-line', !print && 'cursor-pointer hover:bg-[#F9FAFB]')} onClick={print ? undefined : onToggle}>
        <td className={cn('py-2.5', print ? 'pl-0' : 'pl-5')}>
          <div className="flex items-center gap-2">
            {!print && (p.open_docs.length ? open ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" /> : <span className="w-4" />)}
            <div>
              <div className="font-medium">
                {p.name}
                {!print && p.partner_id && (
                  <button
                    type="button"
                    title="Kartela – raporti i partnerit"
                    onClick={(e) => {
                      e.stopPropagation()
                      onCard()
                    }}
                    className="ml-2 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand-600 hover:bg-brand-100"
                  >
                    <FileText className="h-3.5 w-3.5" /> Kartela
                  </button>
                )}
              </div>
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

interface NetRow {
  key: string
  partner_id: string | null
  name: string
  nui: string | null
  /** what the partner owes us at the end (as customer) */
  receivable: number
  /** what we owe the partner at the end (as supplier) */
  payable: number
  net: number
  overdue_in: number
  overdue_out: number
}

/**
 * Klient + furnitor (neto): for partners we sell to and buy from, both balances at the end of the period and what
 * remains after offsetting them (+ the partner owes us, − we owe the partner).
 */
function NetBalances({
  client,
  tabs,
  range,
  setRange,
  onCard,
}: {
  client: Client
  tabs: React.ReactNode
  range: { from: string; to: string }
  setRange: (r: { from: string; to: string }) => void
  onCard: (partnerId: string | null) => void
}) {
  const [onlyBoth, setOnlyBoth] = useState(true)
  const [printing, setPrinting] = useState(false)
  const q = useQuery({
    queryKey: ['client', client.id, 'partner-balances', 'net', range.from, range.to],
    queryFn: () => Promise.all([fetchPartnerBalances(client.id, 'receivable', range.from, range.to), fetchPartnerBalances(client.id, 'payable', range.from, range.to)]),
    enabled: range.from <= range.to,
    retry: false,
  })
  useEffect(() => {
    if (!printing) return
    const t = setTimeout(() => {
      window.print()
      setPrinting(false)
    }, 80)
    return () => clearTimeout(t)
  }, [printing])
  const all = useMemo(() => {
    // one row per partner: by card, and invoices with only a name join the card of the same name (or NUI)
    const m = new Map<string, NetRow>()
    const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
    const get = (p: PartnerBalance) => {
      let r = p.partner_id ? m.get(p.partner_id) : [...m.values()].find((x) => nameKey(x.name) === nameKey(p.name) || (p.nui && x.nui === p.nui))
      if (!r) {
        const key = p.partner_id ?? 'n:' + nameKey(p.name)
        m.set(key, (r = { key, partner_id: p.partner_id, name: p.name, nui: p.nui, receivable: 0, payable: 0, net: 0, overdue_in: 0, overdue_out: 0 }))
      }
      r.nui ??= p.nui
      return r
    }
    // the cards of both sides first, then the invoices with only a name
    const both = [...(q.data?.[0] ?? []).map((p) => ({ p, out: false })), ...(q.data?.[1] ?? []).map((p) => ({ p, out: true }))]
    for (const { p, out } of both.sort((a, b) => Number(!a.p.partner_id) - Number(!b.p.partner_id))) {
      const r = get(p)
      if (out) {
        r.payable += p.closing
        r.overdue_out += p.overdue
      } else {
        r.receivable += p.closing
        r.overdue_in += p.overdue
      }
    }
    return [...m.values()]
      .map((r) => ({ ...r, net: Math.round((r.receivable - r.payable) * 100) / 100 }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name))
  }, [q.data])
  const both = all.filter((r) => r.receivable !== 0 && r.payable !== 0)
  const list = onlyBoth ? both : all.filter((r) => r.receivable !== 0 || r.payable !== 0)
  const sum = list.reduce((a, r) => ({ receivable: a.receivable + r.receivable, payable: a.payable + r.payable, net: a.net + r.net }), { receivable: 0, payable: 0, net: 0 })
  const title = 'Saldot e partnerëve – klient dhe furnitor, neto pas kompensimit'
  const netText = (v: number) => (v > 0 ? 'na ka borxh' : v < 0 ? 'i kemi borxh' : '—')

  const xlsx = () =>
    downloadSheets(`saldot-neto-${range.from}-${range.to}.xlsx`, [
      {
        name: 'Neto',
        title: `${client.name} · ${title} · ${formatDay(range.from)} – ${formatDay(range.to)}`,
        columns: ['Partneri', 'NUI', 'Na ka borxh (si klient)', 'I kemi borxh (si furnitor)', 'Neto', 'Kush i ka borxh'],
        rows: list.map((r) => [r.name, r.nui, r.receivable, r.payable, r.net, netText(r.net)]),
      },
    ])

  const table = (print: boolean) => (
    <table className="w-full text-sm">
      <thead className={cn('text-left text-muted', !print && 'bg-[#F9FAFB]')}>
        <tr>
          <th className={cn('py-2', print ? 'pl-0' : 'pl-5')}>Partneri</th>
          <th className="text-right">Na ka borxh (si klient)</th>
          <th className="text-right">I kemi borxh (si furnitor)</th>
          <th className={cn('text-right', print ? 'pr-0' : 'pr-5')}>Neto</th>
        </tr>
      </thead>
      <tbody>
        {list.map((r) => (
          <tr
            key={r.key}
            className={cn('border-t border-line', !print && r.partner_id && 'cursor-pointer hover:bg-[#F9FAFB]')}
            title={!print && r.partner_id ? 'Hap kartelën – raportin e partnerit' : undefined}
            onClick={print || !r.partner_id ? undefined : () => onCard(r.partner_id)}
          >
            <td className={cn('py-2.5', print ? 'pl-0' : 'pl-5')}>
              <div className="font-medium">
                {r.name}
                {!print && r.partner_id && <FileText className="ml-1.5 inline h-3.5 w-3.5 text-brand-600" />}
              </div>
              {r.nui && <div className="text-xs text-muted">NUI {r.nui}</div>}
            </td>
            <td className="text-right tabular-nums">
              {r.receivable ? formatEUR(r.receivable) : '—'}
              {r.overdue_in > 0 && <div className="text-xs text-warn-700">me vonesë {formatEUR(r.overdue_in)}</div>}
            </td>
            <td className="text-right tabular-nums">
              {r.payable ? formatEUR(r.payable) : '—'}
              {r.overdue_out > 0 && <div className="text-xs text-warn-700">me vonesë {formatEUR(r.overdue_out)}</div>}
            </td>
            <td className={cn('text-right tabular-nums', print ? 'pr-0' : 'pr-5')}>
              <div className="font-semibold">{formatEUR(Math.abs(r.net))}</div>
              <div className={cn('text-xs', r.net > 0 ? 'text-brand-600' : r.net < 0 ? 'text-warn-700' : 'text-muted')}>{netText(r.net)}</div>
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t-2 border-ink font-semibold">
          <td className={cn('py-2.5', print ? 'pl-0' : 'pl-5')}>Gjithsej ({list.length})</td>
          <td className="text-right tabular-nums">{formatEUR(sum.receivable)}</td>
          <td className="text-right tabular-nums">{formatEUR(sum.payable)}</td>
          <td className={cn('text-right tabular-nums', print ? 'pr-0' : 'pr-5')}>{formatEUR(sum.net)}</td>
        </tr>
      </tfoot>
    </table>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {tabs}
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label="Nga" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value || range.from })} />
          <DateInput label="Deri" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value || range.to })} />
          <Button variant="secondary" onClick={() => void xlsx()} disabled={!list.length}>
            Excel
          </Button>
          <Button variant="secondary" onClick={() => setPrinting(true)} disabled={!list.length}>
            <Printer className="h-4 w-4" /> Printo / PDF
          </Button>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm text-muted">
        <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={onlyBoth} onChange={(e) => setOnlyBoth(e.target.checked)} />
        Vetëm partnerët që janë edhe klient edhe furnitor ({both.length})
      </label>
      <Card className="overflow-x-auto">
        {q.error ? (
          <p className={cn('px-5 py-8 text-sm', q.error instanceof DailyNotMigrated ? 'text-amber-700' : 'text-warn-700')}>{(q.error as Error).message}</p>
        ) : !q.data ? (
          <p className="py-10 text-center text-muted">{range.from > range.to ? 'Data "Nga" është pas datës "Deri".' : 'Duke llogaritur…'}</p>
        ) : !list.length ? (
          <EmptyState
            icon={<Scale className="h-6 w-6" />}
            title={onlyBoth ? 'Asnjë partner me borxh në të dy anët' : 'Asnjë saldo e hapur'}
            text={onlyBoth ? 'Këtu dalin partnerët që na kanë borxh si klientë dhe të cilëve u kemi borxh si furnitorë. Hiqe zgjedhjen për t’i parë të gjithë.' : 'Nuk ka saldo të hapur në fund të periudhës.'}
          />
        ) : (
          table(false)
        )}
      </Card>
      {printing &&
        createPortal(
          <div className="print-root print-a4 hidden bg-white p-2 text-[11px] text-black">
            <div className="mb-1">
              {client.name}
              {client.nui && ` · NUI ${client.nui}`}
            </div>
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
