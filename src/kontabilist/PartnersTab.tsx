import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Pencil, Plus, Printer, Search, Users } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select, Table, Tabs, Td, Th } from '@/components/ui'
import { formatEUR } from '@/lib/money'
import { PAY_TONE_CLASS, payState } from './today'
import { formatDay } from '@/features/accounting/api'
import { downloadSheets as downloadWorkbook } from './xls'
import { fetchPartnerBalances } from './daily'
import { kosovoDateISO } from '@/lib/clock'
import { deletePartner, fetchPartners, fetchStatement, ROLE_LABEL, savePartner, type Partner, type PartnerInput, type PartnerRole, type StatementRow } from './api'
import { useCan } from './perms'

export const EMPTY_PARTNER: PartnerInput = { role: 'customer', name: '', nui: '', fiscal_number: '', vat_number: '', address: '', city: '', country: 'Kosovë', phone: '', email: '', note: '' }

/** Customers and suppliers of one client, with what they owe / what is owed to them. */
export function PartnersTab({ clientId, clientName, from, to }: { clientId: string; clientName: string; from: string; to: string }) {
  const canEdit = useCan()('partners.edit')
  const qc = useQueryClient()
  const partners = useQuery({ queryKey: ['client', clientId, 'partners'], queryFn: () => fetchPartners(clientId) })
  const [q, setQ] = useState('')
  const [role, setRole] = useState<'all' | 'customer' | 'supplier'>('all')
  const [edit, setEdit] = useState<PartnerInput | null>(null)
  const [statement, setStatement] = useState<Partner | null>(null)
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get('new') !== '1') return
    if (canEdit) setEdit({ ...EMPTY_PARTNER })
    params.delete('new')
    setParams(params, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (partners.data ?? []).filter(
      (p) =>
        (role === 'all' || p.role === role || p.role === 'both') &&
        (!s || [p.name, p.nui, p.vat_number, p.city, p.email].some((v) => v?.toLowerCase().includes(s))),
    )
  }, [partners.data, q, role])
  const sum = list.reduce((a, p) => ({ r: a.r + p.receivable, p: a.p + p.payable, o: a.o + p.overdue }), { r: 0, p: 0, o: 0 })

  const exportList = () =>
    downloadWorkbook(`partneret-${clientName.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.xlsx`, [
      {
        name: 'Partnerët',
        columns: ['Emri', 'Roli', 'NUI', 'Nr. fiskal', 'Nr. TVSH', 'Adresa', 'Qyteti', 'Shteti', 'Telefoni', 'Email', 'Na detyrohet', 'I detyrohemi', 'Me vonesë', 'Dokumente'],
        rows: list.map((p) => [p.name, ROLE_LABEL[p.role], p.nui, p.fiscal_number, p.vat_number, p.address, p.city, p.country, p.phone, p.email, p.receivable, p.payable, p.overdue, p.docs]),
      },
    ])

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Klientët dhe furnitorët</h2>
          <p className="text-sm text-muted">
            Na detyrohen {formatEUR(sum.r)} · I detyrohemi {formatEUR(sum.p)}
            {sum.o > 0 && <span className="text-warn-700"> · me vonesë {formatEUR(sum.o)}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative md:w-[240px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Emri, NUI, qyteti" className="h-[44px] w-full rounded-ctl border border-field pl-10 pr-3 focus:border-brand-600 focus:outline-none" />
          </div>
          <Select value={role} onChange={(e) => setRole(e.target.value as typeof role)} options={[{ value: 'all', label: 'Të gjithë' }, { value: 'customer', label: 'Blerësit' }, { value: 'supplier', label: 'Furnitorët' }]} />
          <Button variant="secondary" onClick={() => void exportList()} disabled={!list.length}>
            Excel
          </Button>
          {canEdit && (
            <Button onClick={() => setEdit({ ...EMPTY_PARTNER })}>
              <Plus className="h-4 w-4" /> Partner i ri
            </Button>
          )}
        </div>
      </div>

      {!partners.data ? (
        <p className={partners.error ? 'px-5 py-8 text-sm text-warn-700' : 'py-10 text-center text-muted'}>{partners.error ? (partners.error as Error).message : 'Duke ngarkuar…'}</p>
      ) : list.length === 0 ? (
        <EmptyState icon={<Users className="h-6 w-6" />} title={partners.data.length ? 'Asnjë partner me këtë kërkim' : 'Asnjë partner ende'} text="Shto blerësit dhe furnitorët e këtij biznesi; zgjidhen te faturat dhe ruhen me historikun e tyre." />
      ) : (
        <Table>
          <thead className="bg-[#F9FAFB]">
            <tr>
              <Th className="pl-5">Partneri</Th>
              <Th className="hidden md:table-cell">NUI / TVSH</Th>
              <Th className="text-right">Na detyrohet</Th>
              <Th className="hidden text-right md:table-cell">I detyrohemi</Th>
              <Th className="hidden text-right lg:table-cell">Dokumente</Th>
              <Th className="pr-5" />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'opacity-60'}>
                <Td className="pl-5">
                  <button type="button" className="text-left" onClick={() => setStatement(p)}>
                    <div className="font-medium text-brand-600 hover:underline">{p.name}</div>
                    <div className="text-xs text-muted">
                      {ROLE_LABEL[p.role]}
                      {p.city && ` · ${p.city}`}
                      {!p.active && ' · arkivuar'}
                    </div>
                  </button>
                </Td>
                <Td className="hidden text-sm md:table-cell">{[p.nui, p.vat_number].filter(Boolean).join(' · ') || '—'}</Td>
                <Td className="text-right">
                  {p.receivable ? formatEUR(p.receivable) : '—'}
                  {p.overdue > 0 && <div className="text-xs text-warn-700">me vonesë {formatEUR(p.overdue)}</div>}
                </Td>
                <Td className="hidden text-right md:table-cell">{p.payable ? formatEUR(p.payable) : '—'}</Td>
                <Td className="hidden text-right lg:table-cell">{p.docs}</Td>
                <Td className="whitespace-nowrap pr-5 text-right">
                  <button type="button" title="Kartela" onClick={() => setStatement(p)} className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-ink">
                    <FileText className="h-4 w-4" />
                  </button>
                  <button type="button" title="Ndrysho" onClick={() => setEdit({ ...p })} className={`${canEdit ? '' : 'hidden '}inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-ink`}>
                    <Pencil className="h-4 w-4" />
                  </button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <PartnerDialog
        clientId={clientId}
        value={edit}
        onClose={() => setEdit(null)}
        onSaved={() => {
          setEdit(null)
          void qc.invalidateQueries({ queryKey: ['client', clientId, 'partners'] })
        }}
      />
      <StatementDialog clientId={clientId} partner={statement} clientName={clientName} from={from} to={to} onClose={() => setStatement(null)} />
    </Card>
  )
}

export function PartnerDialog({
  clientId,
  value,
  onClose,
  onSaved,
}: {
  clientId: string
  value: PartnerInput | null
  onClose: () => void
  onSaved: (id: string, name: string) => void
}) {
  const [f, setF] = useState<PartnerInput>(EMPTY_PARTNER)
  useEffect(() => {
    if (value) setF({ ...EMPTY_PARTNER, ...value })
  }, [value])
  const save = useMutation({ mutationFn: () => savePartner(clientId, f), onSuccess: (id) => onSaved(id, f.name) })
  const remove = useMutation({ mutationFn: () => deletePartner(value!.id!), onSuccess: () => onSaved(value!.id!, f.name) })
  const set = (k: keyof PartnerInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  return (
    <Dialog
      open={Boolean(value)}
      onClose={onClose}
      title={value?.id ? 'Ndrysho partnerin' : 'Partner i ri'}
      width="md:max-w-[620px]"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {value?.id && (
              <Button variant="ghost" className="text-warn-700" loading={remove.isPending} onClick={() => remove.mutate()}>
                Fshi / arkivo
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
      <div className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <Input label="Emri i partnerit" value={f.name} onChange={set('name')} autoFocus />
        </div>
        <Select label="Roli" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as PartnerRole })} options={(Object.keys(ROLE_LABEL) as PartnerRole[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
        <Input label="NUI" inputMode="numeric" maxLength={9} value={f.nui ?? ''} onChange={(e) => setF({ ...f, nui: e.target.value.replace(/\D/g, '') })} />
        <Input label="Nr. fiskal" value={f.fiscal_number ?? ''} onChange={set('fiscal_number')} />
        <Input label="Nr. i TVSH-së" value={f.vat_number ?? ''} onChange={set('vat_number')} />
        <Input label="Adresa" value={f.address ?? ''} onChange={set('address')} />
        <Input label="Qyteti" value={f.city ?? ''} onChange={set('city')} />
        <Input label="Shteti" value={f.country} onChange={set('country')} />
        <Input label="Telefoni" value={f.phone ?? ''} onChange={set('phone')} />
        <div className="md:col-span-2">
          <Input label="Email" type="email" value={f.email ?? ''} onChange={set('email')} />
        </div>
        <div className="md:col-span-2">
          <Input label="Shënim" value={f.note ?? ''} onChange={set('note')} />
        </div>
      </div>
      {(save.error || remove.error) && <p className="mt-3 text-sm text-warn-700">{((save.error ?? remove.error) as Error).message}</p>}
      {remove.data === 'archived' && <p className="mt-3 text-sm text-muted">Partneri ka dokumente, prandaj u arkivua.</p>}
    </Dialog>
  )
}

type CardView = 'sale' | 'purchase' | 'net'
const CARD_VIEWS: Record<CardView, { tab: string; title: string; end: (v: number) => string }> = {
  sale: { tab: 'Si klient', title: 'si klient', end: (v) => (v >= 0 ? 'Na ka borxh' : 'I kemi borxh (parapagim)') },
  purchase: { tab: 'Si furnitor', title: 'si furnitor', end: (v) => (v >= 0 ? 'I kemi borxh' : 'Na ka borxh (parapagim)') },
  net: { tab: 'Klient + furnitor (neto)', title: 'klient dhe furnitor – kompensimi', end: (v) => (v > 0 ? 'Neto: na ka borxh' : v < 0 ? 'Neto: i kemi borxh' : 'Neto: të barabartë') },
}
const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * Kartela e partnerit: documents and payments with the running balance; print / Excel. A partner that is customer and
 * supplier gets three views: as customer (debit = our invoice, credit = what they paid), as supplier (credit = their
 * invoice, debit = what we paid) and the net of both (+ = the partner owes us) – for offsetting the two balances.
 */
export function StatementDialog({ clientId, partner, clientName, from, to, onClose }: { clientId: string; partner: Partner | null; clientName: string; from: string; to: string; onClose: () => void }) {
  const [range, setRange] = useState({ from, to })
  const [view, setView] = useState<CardView>('sale')
  useEffect(() => setRange({ from, to }), [from, to, partner?.id])
  useEffect(() => setView(partner?.role === 'supplier' ? 'purchase' : partner?.role === 'both' ? 'net' : 'sale'), [partner?.id, partner?.role])
  const st = useQuery({ queryKey: ['statement', partner?.id, range.from, range.to], queryFn: () => fetchStatement(partner!.id, range.from, range.to), enabled: Boolean(partner) })
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    if (!printing) return
    const t = setTimeout(() => {
      window.print()
      setPrinting(false)
    }, 50)
    return () => clearTimeout(t)
  }, [printing])

  const all = st.data?.rows ?? []
  const hasSale = all.some((r) => r.kind === 'sale')
  const hasPurchase = all.some((r) => r.kind === 'purchase')
  // both sides: by role, by documents in the period or by a balance from before
  const twoSided = partner?.role === 'both' || (hasSale && hasPurchase) || Boolean(st.data?.opening_sale && st.data?.opening_purchase)
  const shown: CardView = twoSided ? view : hasPurchase && !hasSale ? 'purchase' : hasSale ? 'sale' : view
  // the balance before the period per side; before 0063 only the sum is known – given to the partner's main side
  const os = st.data?.opening_sale ?? (partner?.role === 'supplier' ? 0 : (st.data?.opening ?? 0))
  const op = st.data?.opening_purchase ?? (partner?.role === 'supplier' ? (st.data?.opening ?? 0) : 0)
  const opening = shown === 'sale' ? os : shown === 'purchase' ? op : r2(os - op)
  // purchase rows from the supplier's side: their invoice is a credit, our payment a debit
  const flip = (r: StatementRow) => (r.kind === 'purchase' ? { ...r, debit: r.credit, credit: r.debit } : r)
  let bal = opening
  const rows = all
    .filter((r) => (shown === 'net' ? r.kind === 'sale' || r.kind === 'purchase' : r.kind === shown))
    .map(flip)
    .map((r) => {
      bal = r2(bal + (shown === 'purchase' ? r.credit - r.debit : r.debit - r.credit))
      return { ...r, balance: bal }
    })
  // the two balances at the end (for the summary)
  const endOf = (k: 'sale' | 'purchase') =>
    r2(all.filter((r) => r.kind === k).reduce((a, r) => a + r.debit - r.credit, k === 'sale' ? os : op))
  const owesUs = endOf('sale')
  const weOwe = endOf('purchase')
  const label = (r: StatementRow) =>
    r.type === 'payment'
      ? r.kind === 'purchase'
        ? 'Pagesë furnitorit'
        : 'Arkëtim'
      : r.type === 'credit_note'
        ? r.kind === 'purchase'
          ? 'Kreditore e furnitorit'
          : 'Kreditore'
        : r.type === 'debit_note'
          ? 'Debitore'
          : r.kind === 'purchase'
            ? 'Faturë blerjeje'
            : 'Faturë shitjeje'
  const v = CARD_VIEWS[shown]
  const slug = (partner?.name ?? '').replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()
  const kindName = shown === 'sale' ? 'klientit' : shown === 'purchase' ? 'furnitorit' : 'partnerit'
  const reportTitle = `Raporti i ${kindName} – ${partner?.name ?? ''}`

  // the period in the view's terms: + raises the balance (our invoice / their invoice as supplier), − lowers it
  const amt = (r: StatementRow) => (shown === 'purchase' ? r.credit - r.debit : r.debit - r.credit)
  const docs = rows.filter((r) => r.type !== 'payment')
  const pays = rows.filter((r) => r.type === 'payment')
  const invoiced = r2(docs.reduce((a, r) => a + Math.max(0, amt(r)), 0))
  const credited = r2(docs.reduce((a, r) => a + Math.max(0, -amt(r)), 0))
  const paid = r2(pays.reduce((a, r) => a - amt(r), 0))

  // open invoices at the end of the period (with due date, paid so far and what is left) of the view's side(s)
  const openQ = useQuery({
    queryKey: ['client', clientId, 'partner-balances', 'card', partner?.id, range.from, range.to],
    queryFn: async () => {
      const [receivable, payable] = await Promise.all([
        fetchPartnerBalances(clientId, 'receivable', range.from, range.to, partner!.id),
        fetchPartnerBalances(clientId, 'payable', range.from, range.to, partner!.id),
      ])
      return { receivable, payable }
    },
    enabled: Boolean(partner) && range.from <= range.to,
    retry: false,
  })
  const sides = shown === 'sale' ? (['receivable'] as const) : shown === 'purchase' ? (['payable'] as const) : (['receivable', 'payable'] as const)
  const openDocs = sides.flatMap((sd) => (openQ.data?.[sd] ?? []).flatMap((p) => p.open_docs.map((d) => ({ ...d, side: sd }))))
  const overdue = r2(sides.reduce((a, sd) => a + (openQ.data?.[sd] ?? []).reduce((b, p) => b + p.overdue, 0), 0))
  const sideLabel = (sd: 'receivable' | 'payable') => (sd === 'receivable' ? 'Na ka borxh' : 'I kemi borxh')

  const details: [string, string][] = partner
    ? (
        [
          ['Partneri', partner.name],
          ['Roli', ROLE_LABEL[partner.role]],
          ['NUI', partner.nui],
          ['Nr. fiskal', partner.fiscal_number],
          ['Nr. i TVSH-së', partner.vat_number],
          ['Adresa', [partner.address, partner.city, partner.country].filter(Boolean).join(', ')],
          ['Telefoni', partner.phone],
          ['Email', partner.email],
        ] as [string, string | null][]
      ).filter((x): x is [string, string] => Boolean(x[1]))
    : []
  const totals: [string, number][] =
    shown === 'net'
      ? [
          ['Na ka borxh (si klient)', owesUs],
          ['I kemi borxh (si furnitor)', weOwe],
          [`Neto – ${owesUs - weOwe >= 0 ? 'na ka borxh' : 'i kemi borxh'}`, Math.abs(r2(owesUs - weOwe))],
          ['Me vonesë (të dyja anët)', overdue],
        ]
      : [
          ['Saldo fillestare', opening],
          [shown === 'sale' ? 'Faturuar' : 'Faturat e furnitorit', invoiced],
          ...(credited ? ([['Notat kreditore', credited]] as [string, number][]) : []),
          [shown === 'sale' ? 'Paguar nga klienti' : 'I paguar furnitorit', paid],
          [`Saldo në fund – ${v.end(bal).toLowerCase()}`, Math.abs(bal)],
          ['Nga kjo me vonesë', overdue],
        ]

  const xlsx = () =>
    downloadWorkbook(`raporti-${kindName}-${slug}-${range.from}-${range.to}.xlsx`, [
      {
        name: 'Përmbledhja',
        title: `${clientName} · ${reportTitle} · ${formatDay(range.from)} – ${formatDay(range.to)}`,
        columns: ['Përshkrimi', 'Vlera'],
        rows: [...details, ['', ''], ...totals] as (string | number)[][],
      },
      {
        name: 'Lëvizjet',
        columns: ['Data', 'Dokumenti', 'Nr.', 'Përshkrimi', 'Debi', 'Kredi', 'Saldo'],
        rows: [[range.from, 'Saldo fillestare', '', '', '', '', opening], ...rows.map((r) => [r.date, label(r), r.doc_no, r.text, r.debit || null, r.credit || null, r.balance])],
      },
      {
        name: 'Faturat e hapura',
        columns: ['Ana', 'Fatura', 'Data', 'Maturimi', 'Totali', 'Paguar', 'Mbetet', 'Ditë vonesë'],
        rows: openDocs.map((d) => [sideLabel(d.side), d.doc_no, d.doc_date, d.due_date, d.total, d.paid, d.open, d.days || null]),
      },
    ])

  const totalsGrid = (
    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-3">
      {totals.map(([l, x], i) => (
        <div key={l} className={`rounded-ctl border border-line px-3 py-2 ${(shown === 'net' ? i === 2 : l.startsWith('Saldo në fund')) ? 'border-brand-600/30 bg-brand-100/40' : ''}`}>
          <div className="text-xs text-muted">{l}</div>
          <div className={`font-semibold tabular-nums ${l.includes('vonesë') && x > 0 ? 'text-warn-700' : ''}`}>{formatEUR(x)}</div>
        </div>
      ))}
    </div>
  )

  const openTable = (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted">
        <tr>
          {shown === 'net' && <th className="py-1.5 font-medium">Ana</th>}
          <th className="py-1.5 font-medium">Fatura</th>
          <th className="font-medium">Data</th>
          <th className="font-medium">Maturimi</th>
          <th className="text-right font-medium">Totali</th>
          <th className="text-right font-medium">Paguar</th>
          <th className="text-right font-medium">Mbetet</th>
          <th className="pl-3 font-medium">Statusi</th>
        </tr>
      </thead>
      <tbody>
        {openDocs.map((x) => (
          <tr key={x.side + x.id} className="border-t border-line">
            {shown === 'net' && <td className="py-2 text-muted">{sideLabel(x.side)}</td>}
            <td className="py-2">{x.doc_no ?? '—'}</td>
            <td className="tabular-nums">{formatDay(x.doc_date)}</td>
            <td className={`tabular-nums ${x.days > 0 ? 'text-warn-700' : ''}`}>
              {formatDay(x.due_date)}
              {x.days > 0 && <span className="text-xs"> · {x.days} ditë vonesë</span>}
            </td>
            <td className="text-right tabular-nums text-muted">{formatEUR(x.total)}</td>
            <td className="text-right tabular-nums">{x.paid ? formatEUR(x.paid) : '—'}</td>
            <td className={`text-right font-medium tabular-nums ${x.days > 0 ? 'text-warn-700' : ''}`}>{formatEUR(x.open)}</td>
            <td className="pl-3">
              {(() => {
                const st = payState({ ...x, due_date: x.due_date }, kosovoDateISO())
                return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold ${PAY_TONE_CLASS[st.tone]}`}>{st.late ? `${st.label.startsWith('Pjes') ? 'Pjesërisht · ' : ''}Me vonesë` : st.label.startsWith('Pjes') ? 'Pjesërisht e paguar' : st.label}</span>
              })()}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  const table = (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-line text-left text-muted">
          <th className="py-2">Data</th>
          <th>Dokumenti</th>
          <th className="text-right">Debi</th>
          <th className="text-right">Kredi</th>
          <th className="text-right">Saldo</th>
        </tr>
      </thead>
      <tbody>
        <tr className="border-b border-line">
          <td className="py-2">{formatDay(range.from)}</td>
          <td>Saldo fillestare</td>
          <td />
          <td />
          <td className="text-right font-medium">{formatEUR(opening)}</td>
        </tr>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-line">
            <td className="py-2 whitespace-nowrap">{formatDay(r.date)}</td>
            <td>
              {label(r)} {r.doc_no && <span className="text-muted">· {r.doc_no}</span>}
              {r.text && <div className="text-xs text-muted">{r.text}</div>}
            </td>
            <td className="text-right">{r.debit ? formatEUR(r.debit) : ''}</td>
            <td className="text-right">{r.credit ? formatEUR(r.credit) : ''}</td>
            <td className="text-right font-medium">{formatEUR(r.balance)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  return (
    <>
      <Dialog
        open={Boolean(partner)}
        onClose={onClose}
        title={`Kartela – ${partner?.name ?? ''}`}
        subtitle={[partner?.nui && `NUI ${partner.nui}`, partner && ROLE_LABEL[partner.role]].filter(Boolean).join(' · ')}
        width="md:max-w-[900px]"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => void xlsx()} disabled={!st.data}>
              Excel
            </Button>
            <Button variant="secondary" onClick={() => setPrinting(true)} disabled={!st.data}>
              <Printer className="h-4 w-4" /> Printo raportin / PDF
            </Button>
            <Button onClick={onClose}>Mbyll</Button>
          </div>
        }
      >
        <div className="mb-3 flex flex-col gap-3">
          {twoSided && <Tabs value={view} onChange={setView} options={(Object.keys(CARD_VIEWS) as CardView[]).map((k) => ({ value: k, label: CARD_VIEWS[k].tab }))} />}
          <div className="flex flex-wrap items-end gap-2">
            <Input label="Nga" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            <Input label="Deri" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            {st.data && (
              <Badge tone={bal > 0 ? 'amber' : 'success'} className="mb-3">
                {v.end(bal)} {formatEUR(Math.abs(bal))}
              </Badge>
            )}
          </div>
          {st.data && totalsGrid}
          {shown === 'net' && (
            <p className="text-xs text-muted">
              Neto: faturat tona dhe pagesat që i kemi bërë partnerit rrisin saldon; faturat e tij dhe pagesat që na i ka bërë e ulin. Saldo pozitive = na ka borxh,
              negative = i kemi borxh – shuma që mbetet pas kompensimit.
            </p>
          )}
        </div>
        {st.isLoading ? <p className="py-8 text-center text-muted">Duke ngarkuar…</p> : st.error ? <p className="text-sm text-warn-700">{(st.error as Error).message}</p> : table}
        {openDocs.length > 0 && (
          <section className="mt-4">
            <h3 className="mb-1 font-semibold">
              Faturat e hapura më {formatDay(range.to)}
              {overdue > 0 && <span className="ml-2 text-sm font-normal text-warn-700">me vonesë {formatEUR(overdue)}</span>}
            </h3>
            {openTable}
          </section>
        )}
      </Dialog>
      {printing &&
        createPortal(
          <div className="print-root print-a4 hidden bg-white p-2 text-[11px] text-black">
            <div className="mb-2 flex justify-between text-[10px]">
              <span>{clientName}</span>
              <span>Nxjerrë më {formatDay(kosovoDateISO())}</span>
            </div>
            <h1 className="text-[18px] font-semibold tracking-[-0.015em]">
              {reportTitle}
              {twoSided && <span className="font-normal"> ({v.title})</span>}
            </h1>
            <div className="mb-3">
              Periudha {formatDay(range.from)} – {formatDay(range.to)}
            </div>
            <table className="mb-3 text-[11px]">
              <tbody>
                {details.map(([k, x]) => (
                  <tr key={k}>
                    <td className="pr-4 text-muted">{k}</td>
                    <td>{x}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mb-3">{totalsGrid}</div>
            <h2 className="mb-1 text-[13px] font-semibold">Lëvizjet</h2>
            {table}
            <div className="mt-2 text-right font-semibold">
              {v.end(bal)} në fund: {formatEUR(Math.abs(bal))}
            </div>
            {openDocs.length > 0 && (
              <>
                <h2 className="mb-1 mt-4 text-[13px] font-semibold">Faturat e hapura më {formatDay(range.to)}</h2>
                {openTable}
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  )
}

