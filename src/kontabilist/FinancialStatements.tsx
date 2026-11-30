import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, Printer } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { Client } from './api'
import { A4Preview } from './A4Preview'
import { slug } from './archive'
import { fetchJournal, fetchTrialBalance } from './ledger'
import { downloadStatements } from './officeFormsApi'
import { downloadReport } from './reportApi'
import type { Row as ReportRow } from './reportXlsx'
import { buildStatements, type EquityTable, type FinancialStatements, type Statement } from './statements'

const nf2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const amt = (v: number) => (Math.abs(v) < 0.005 ? '–' : v < 0 ? `(${nf2.format(-v)})` : nf2.format(v))
const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const dayBefore = (iso: string) => {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() - 1)
  return d.toISOString().slice(0, 10)
}

type Key = 'position' | 'income' | 'cashflow' | 'equity'
const TABS: { key: Key; label: string }[] = [
  { key: 'position', label: 'Pozita financiare' },
  { key: 'income', label: 'Të ardhurat gjithëpërfshirëse' },
  { key: 'cashflow', label: 'Rrjedha e parasë' },
  { key: 'equity', label: 'Ndryshimet në ekuitet' },
]

/** Head of each statement: company, numbers, title, date or period, currency. */
function Head({ client, title, when }: { client: Client; title: string; when: string }) {
  return (
    <div className="mb-[6mm] border-b-[0.5mm] border-[#111827] pb-[3mm]">
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="text-[12pt] font-bold">{client.name}</div>
          <div className="text-[8.5pt] text-[#4B5563]">{[client.nui && `NUI ${client.nui}`, [client.address, client.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="text-right text-[8.5pt] text-[#4B5563]">Në euro (€)</div>
      </div>
      <div className="mt-[4mm] text-[15pt] font-semibold tracking-[-0.01em] text-[#111827]">{title}</div>
      <div className="text-[9.5pt] text-[#374151]">{when}</div>
    </div>
  )
}

function StatementBody({ s }: { s: Statement }) {
  return (
    <table className="w-full border-collapse text-[9.5pt]">
      <tbody>
        {s.blocks.map((b, bi) => (
          <Fragment key={bi}>
            {b.title && (
              <tr>
                <td colSpan={2} className="pb-[1mm] pt-[4mm] text-[8pt] font-semibold uppercase tracking-[0.08em] text-[#4B5563]">
                  {b.title}
                </td>
              </tr>
            )}
            {b.lines.map((l, i) => (
              <tr key={i} className="border-b border-[#F0F1F3]">
                <td className={cn('py-[1.2mm]', l.detail ? 'pl-[8mm] text-[#374151]' : 'pl-[3mm]')}>
                  {l.code && <span className="mr-2 font-mono text-[8pt] text-[#9CA3AF]">{l.code}</span>}
                  {l.label}
                </td>
                <td className={cn('py-[1.2mm] text-right tabular-nums', l.detail ? 'text-[#374151]' : 'font-medium')}>{amt(l.amount)}</td>
              </tr>
            ))}
            {b.total && (
              <tr className="border-t border-[#9CA3AF]">
                <td className="py-[1.6mm] font-semibold">{b.total.label}</td>
                <td className="py-[1.6mm] text-right font-semibold tabular-nums">{amt(b.total.amount)}</td>
              </tr>
            )}
          </Fragment>
        ))}
        <tr>
          <td colSpan={2} className="h-[4mm]" />
        </tr>
        {s.result.map((l, i) => (
          <tr key={l.label} className={i === s.result.length - 1 ? 'bg-[#111827] text-white' : 'border-b border-[#E5E7EB]'}>
            <td className={cn('px-[3mm] py-[2mm]', i === s.result.length - 1 ? 'font-bold' : 'font-medium')}>{l.label}</td>
            <td className={cn('px-[3mm] py-[2mm] text-right tabular-nums', i === s.result.length - 1 ? 'font-bold' : 'font-medium')}>{amt(l.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function EquityBody({ t }: { t: EquityTable }) {
  return (
    <table className="w-full border-collapse text-[9pt]">
      <thead>
        <tr className="border-b border-[#9CA3AF] bg-[#F3F4F6]">
          <th className="px-[2mm] py-[2mm] text-left text-[7.5pt] font-semibold uppercase tracking-[0.06em] text-[#4B5563]" />
          {t.columns.map((c) => (
            <th key={c} className="px-[2mm] py-[2mm] text-right text-[7.5pt] font-semibold uppercase tracking-[0.06em] text-[#4B5563]">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {t.rows.map((r, i) => (
          <tr key={r.label} className={cn(r.total && i === t.rows.length - 1 ? 'bg-[#111827] text-white' : r.total ? 'bg-[#F9FAFB] font-semibold' : 'border-b border-[#F0F1F3]')}>
            <td className={cn('px-[2mm] py-[2mm]', r.total && 'font-semibold')}>{r.label}</td>
            {r.values.map((v, k) => (
              <td key={k} className={cn('px-[2mm] py-[2mm] text-right tabular-nums', (r.total || k === r.values.length - 1) && 'font-semibold')}>
                {amt(v)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Signatures() {
  return (
    <div className="mt-[16mm] grid grid-cols-2 gap-[24mm] text-[8.5pt] text-[#4B5563] break-inside-avoid">
      <div>
        <div className="h-[14mm]" />
        <div className="border-t border-[#111827] pt-[1mm]">Përgatiti (kontabilisti)</div>
      </div>
      <div>
        <div className="h-[14mm]" />
        <div className="border-t border-[#111827] pt-[1mm]">Miratoi (personi i autorizuar)</div>
      </div>
    </div>
  )
}

/** One statement as a page: the same on screen, in the PDF and on paper. */
function StatementPage({ k, fs, client, from, to }: { k: Key; fs: FinancialStatements; client: Client; from: string; to: string }) {
  const period = `Për periudhën ${day(from)} – ${day(to)}`
  const when = k === 'position' ? `Më ${day(to)}` : period
  const title = k === 'equity' ? fs.equity.title : fs[k].title
  const warning = k === 'equity' ? fs.equity.warning : fs[k].warning
  return (
    <div className="text-[#111827]" style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
      <Head client={client} title={title} when={when} />
      {k === 'equity' ? <EquityBody t={fs.equity} /> : <StatementBody s={fs[k]} />}
      {k === 'equity' && <p className="mt-[3mm] text-[8pt] text-[#6B7280]">Gjendja në fillim është më {day(dayBefore(from))}.</p>}
      {k === 'cashflow' && <p className="mt-[3mm] text-[8pt] text-[#6B7280]">Metoda direkte: çdo regjistrim që prek arkën ose bankën, sipas kontos tjetër të regjistrimit. Transferet ndërmjet arkës dhe bankës nuk janë rrjedhë.</p>}
      {warning && <p className="mt-[3mm] rounded-[1.5mm] bg-[#FFEDE0] px-[3mm] py-[2mm] text-[8.5pt] text-[#9A3412]">{warning}</p>}
      <Signatures />
    </div>
  )
}

/** Raportet → Pasqyrat financiare: the four statements from the entries, with Excel and PDF. */
export function StatementsTab({ client, from, to }: { client: Client; from: string; to: string }) {
  const tb = useQuery({ queryKey: ['client', client.id, 'tb', from, to], queryFn: () => fetchTrialBalance(client.id, from, to) })
  const journal = useQuery({ queryKey: ['client', client.id, 'journal', from, to], queryFn: () => fetchJournal(client.id, from, to) })
  const fs = useMemo(() => (tb.data && journal.data ? buildStatements(tb.data, journal.data, to) : null), [tb.data, journal.data, to])
  const [tab, setTab] = useState<Key>('position')
  const [preview, setPreview] = useState<Key[] | null>(null)
  const ksrfYear = Number(to.slice(0, 4))
  const ksrf = useMutation({ mutationFn: () => downloadStatements(client, ksrfYear) })
  const error = tb.error ?? journal.error

  const xlsx = () => {
    if (!fs) return
    const cols = [{ header: 'Zëri' }, { header: 'Shuma (€)', kind: 'money' as const }]
    const sheet = (name: string, s: Statement, when: string) => ({
      name,
      title: `${s.title} – ${when}`,
      columns: cols,
      filter: false,
      band: false,
      rows: [
        ...s.blocks.flatMap((b): ReportRow[] => [
          ...(b.title ? [{ cells: [b.title.toUpperCase()], style: 'group' as const }] : []),
          ...b.lines.map((l): ReportRow => ({ cells: [l.code ? `${l.code} ${l.label}` : l.label, l.amount], indent: l.detail ? 2 : 1 })),
          ...(b.total ? [{ cells: [b.total.label, b.total.amount], style: 'subtotal' as const }] : []),
        ]),
        ...s.result.map((l, i): ReportRow => ({ cells: [l.label, l.amount], style: i === s.result.length - 1 ? 'grand' : 'total' })),
        ...(s.warning ? [{ cells: [s.warning], style: 'note' as const }] : []),
      ],
    })
    const period = `${day(from)} – ${day(to)}`
    return downloadReport(
      `pasqyrat-financiare-${slug(client.name)}-${from}-${to}.xlsx`,
      [
        sheet('Pozita financiare', fs.position, `më ${day(to)}`),
        sheet('Të ardhurat gjithëpërfshirëse', fs.income, period),
        sheet('Rrjedha e parasë', fs.cashflow, period),
        {
          name: 'Ndryshimet në ekuitet',
          title: `${fs.equity.title} – ${period}`,
          columns: [{ header: 'Zëri' }, ...fs.equity.columns.map((c) => ({ header: c, kind: 'money' as const }))],
          filter: false,
          band: false,
          rows: fs.equity.rows.map((r, i): ReportRow => ({ cells: [r.label, ...r.values], style: i === fs.equity.rows.length - 1 ? 'grand' : r.total ? 'subtotal' : 'data' })),
          landscape: true,
        },
      ],
      { title: 'Pasqyrat financiare', period },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-ctl bg-[#EEF0F3] p-1">
          {TABS.map((t) => (
            <button key={t.key} type="button" onClick={() => setTab(t.key)} className={cn('rounded-[8px] px-3 py-1.5 text-sm font-medium', tab === t.key ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink')}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void xlsx()} disabled={!fs}>
            <Download className="h-4 w-4" /> Excel (4 pasqyrat)
          </Button>
          <Button variant="secondary" onClick={() => setPreview([tab])} disabled={!fs}>
            <Printer className="h-4 w-4" /> PDF i kësaj pasqyre
          </Button>
          <Button onClick={() => setPreview(TABS.map((t) => t.key))} disabled={!fs}>
            <Printer className="h-4 w-4" /> PDF (4 pasqyrat)
          </Button>
        </div>
      </div>

      {error ? (
        <Card className="p-5 text-sm text-warn-700">{(error as Error).message}</Card>
      ) : !fs ? (
        <p className="py-10 text-center text-muted">Duke ngarkuar…</p>
      ) : (
        <Card className="p-6 md:p-8">
          <div className="mx-auto max-w-[760px] font-[Inter]">
            <StatementPage k={tab} fs={fs} client={client} from={from} to={to} />
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <span>Formulari zyrtar KSRF (Excel) për vitin {ksrfYear}:</span>
        <Button size="sm" variant="secondary" loading={ksrf.isPending} onClick={() => ksrf.mutate()}>
          Pasqyrat KSRF {ksrfYear}
        </Button>
        {ksrf.error && <span className="text-warn-700">{(ksrf.error as Error).message}</span>}
        {ksrf.data && <span>U shkarkua.</span>}
      </div>

      {fs && preview && (
        <A4Preview open onClose={() => setPreview(null)} title={preview.length > 1 ? 'Pasqyrat financiare' : TABS.find((t) => t.key === preview[0])!.label} subtitle="Kështu dalin në PDF dhe në letër (A4), secila pasqyrë në faqen e vet.">
          {preview.map((k, i) => (
            <div key={k} style={i < preview.length - 1 ? { breakAfter: 'page', pageBreakAfter: 'always' } : undefined} className={i > 0 ? 'mt-[16mm] border-t border-dashed border-[#D1D5DB] pt-[12mm] print:mt-0 print:border-0 print:pt-0' : ''}>
              <StatementPage k={k} fs={fs} client={client} from={from} to={to} />
            </div>
          ))}
        </A4Preview>
      )}
    </div>
  )
}
