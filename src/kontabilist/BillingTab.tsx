import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { Badge, Button, Card, DecimalInput, Dialog, Input, Select } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { formatEUR } from '@/lib/money'
import type { VatCode } from '@/lib/vat'
import { fetchPartners, type Client, type Partner } from './api'
import { MIGRATION_HINT } from './brand'
import { billRecurring, fetchBilled, fetchRecurring, itemsTotal, saveRecurring, type BillResult, type RecurringItem } from './recurring'

const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const VAT_OPTIONS = [
  { value: 'E', label: '18%' },
  { value: 'D', label: '8%' },
  { value: 'C', label: '0%' },
  { value: 'A', label: 'E liruar' },
]

/**
 * "Faturimi masiv": the regular customers of the business with what they are invoiced every month; for the chosen
 * month one sales invoice per selected customer, each with its own number. A customer already invoiced for that month
 * is shown with its invoice and cannot be invoiced again.
 */
export function BillingTab({ client }: { client: Client }) {
  const qc = useQueryClient()
  const today = kosovoDateISO()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [issue, setIssue] = useState(today)
  const [dueDays, setDueDays] = useState(15)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Partner | null>(null)
  const [result, setResult] = useState<BillResult | null>(null)
  const monthStart = `${month}-01`

  const partners = useQuery({ queryKey: ['client', client.id, 'partners'], queryFn: () => fetchPartners(client.id) })
  const items = useQuery({ queryKey: ['client', client.id, 'recurring'], queryFn: () => fetchRecurring(client.id) })
  const billed = useQuery({ queryKey: ['client', client.id, 'billed', month], queryFn: () => fetchBilled(client.id, monthStart) })

  const byPartner = useMemo(() => {
    const m = new Map<string, RecurringItem[]>()
    for (const i of items.data ?? []) m.set(i.partner_id, [...(m.get(i.partner_id) ?? []), i])
    return m
  }, [items.data])
  const customers = (partners.data ?? []).filter((p) => p.active && p.role !== 'supplier')
  const rows = customers
    .map((p) => {
      const its = byPartner.get(p.id) ?? []
      return { p, items: its, sum: itemsTotal(its), done: billed.data?.get(p.id) }
    })
    // customers with regular items first
    .sort((a, b) => Number(b.items.length > 0) - Number(a.items.length > 0) || a.p.name.localeCompare(b.p.name))
  const ready = rows.filter((r) => r.items.length > 0 && !r.done)
  const chosen = ready.filter((r) => picked.has(r.p.id))
  const chosenTotal = chosen.reduce((a, r) => a + r.sum.total, 0)

  const run = useMutation({
    mutationFn: () => billRecurring(client.id, monthStart, chosen.map((r) => r.p.id), issue, dueDays),
    onSuccess: (r) => {
      setResult(r)
      setPicked(new Set())
      void qc.invalidateQueries({ queryKey: ['client', client.id] })
    },
  })

  const missing = [items.error, billed.error].find((e) => (e as Error | null)?.message === MIGRATION_HINT)
  if (missing) return <Card className="p-5 text-sm text-amber-700">{MIGRATION_HINT}</Card>

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-5">
        <div className="grid gap-3 sm:grid-cols-[180px_180px_140px_1fr] sm:items-end">
          <Input label="Muaji i faturimit" type="month" value={month} onChange={(e) => (setMonth(e.target.value || today.slice(0, 7)), setResult(null), setPicked(new Set()))} />
          <Input label="Data e faturës" type="date" value={issue} onChange={(e) => setIssue(e.target.value || today)} />
          <Input label="Afati (ditë)" inputMode="numeric" value={String(dueDays)} onChange={(e) => setDueDays(Math.min(365, Math.max(0, Number(e.target.value.replace(/\D/g, '')) || 0)))} />
          <p className="text-sm text-muted sm:pb-3">
            Çdo klient i zgjedhur merr një faturë shitjeje me numrin e radhës, me përshkrimin “Faturimi i rregullt – {monthLabel(month)}”. Klientët e faturuar për këtë muaj nuk faturohen sërish.
          </p>
        </div>
      </Card>

      {result && (
        <Card className="p-5 text-sm">
          <div className="font-semibold">
            {result.created.length} fatura u krijuan për {monthLabel(month)}
            {result.created.length > 0 && `: ${result.created.map((c) => c.doc_no).join(', ')}`}
          </div>
          {result.skipped.length > 0 && (
            <p className="mt-2 text-muted">
              {result.skipped.length} ishin faturuar më parë për këtë muaj: {result.skipped.map((s) => `${s.name} (${s.doc_no})`).join(', ')}
            </p>
          )}
          {result.failed.length > 0 && (
            <div className="mt-2 text-warn-700">
              {result.failed.map((f) => (
                <div key={f.partner_id}>
                  {f.name ?? 'Klienti'}: {f.error}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="text-sm">
            <span className="font-semibold">{ready.length}</span> klientë gati për {monthLabel(month)}
            {chosen.length > 0 && (
              <>
                {' '}
                · të zgjedhur <span className="font-semibold">{chosen.length}</span> · {formatEUR(chosenTotal)}
              </>
            )}
          </div>
          <Button disabled={chosen.length === 0} loading={run.isPending} onClick={() => run.mutate()}>
            Faturo klientët e zgjedhur{chosen.length ? ` (${chosen.length})` : ''}
          </Button>
        </div>
        {run.error && <p className="px-5 pt-3 text-sm text-warn-700">{(run.error as Error).message}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line bg-[#F7F8FA] text-left text-[12px] font-semibold text-muted">
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Zgjidhi të gjithë"
                    checked={ready.length > 0 && chosen.length === ready.length}
                    onChange={(e) => setPicked(new Set(e.target.checked ? ready.map((r) => r.p.id) : []))}
                  />
                </th>
                <th className="px-2 py-2.5">Klienti</th>
                <th className="px-2 py-2.5">Artikujt e rregullt</th>
                <th className="px-2 py-2.5 text-right">Baza</th>
                <th className="px-2 py-2.5 text-right">Me TVSH</th>
                <th className="px-2 py-2.5">{monthLabel(month)}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, items: its, sum, done }) => (
                <tr key={p.id} className="border-b border-line last:border-b-0">
                  <td className="px-4 py-2.5">
                    <input type="checkbox" aria-label={`Zgjidh ${p.name}`} disabled={!its.length || Boolean(done)} checked={picked.has(p.id) && !done} onChange={() => toggle(p.id)} />
                  </td>
                  <td className="px-2 py-2.5">
                    <div className="font-medium">{p.name}</div>
                    {p.nui && <div className="text-xs text-muted">NUI {p.nui}</div>}
                  </td>
                  <td className="px-2 py-2.5 text-muted">{its.length ? its.map((i) => i.description).join(', ') : '—'}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{its.length ? formatEUR(sum.base) : ''}</td>
                  <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{its.length ? formatEUR(sum.total) : ''}</td>
                  <td className="px-2 py-2.5">
                    {done ? <Badge tone="success">Faturuar · {done.doc_no}</Badge> : its.length ? <Badge tone="info">Gati</Badge> : <span className="text-xs text-muted">Pa artikuj</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                      {its.length ? 'Artikujt' : 'Shto artikuj'}
                    </Button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-muted">
                    {partners.isLoading ? 'Duke ngarkuar…' : 'Asnjë klient. Shtoji te “Klientët dhe furnitorët”.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <RecurringDialog client={client} partner={editing} items={editing ? byPartner.get(editing.id) ?? [] : []} onClose={() => setEditing(null)} />
    </div>
  )
}

type Line = Omit<RecurringItem, 'id' | 'partner_id'>
const emptyLine = (vat: VatCode): Line => ({ description: '', unit: 'Copë', quantity: 1, unit_price: 0, discount_pct: 0, vat_code: vat })

/** The agreed items of one customer: description, unit, quantity, price without VAT, discount, rate. */
function RecurringDialog({ client, partner, items, onClose }: { client: Client; partner: Partner | null; items: RecurringItem[]; onClose: () => void }) {
  const qc = useQueryClient()
  const vat: VatCode = client.vat_registered ? 'E' : 'A'
  const [lines, setLines] = useState<Line[]>([])
  const [forId, setForId] = useState<string | null>(null)
  if (partner && forId !== partner.id) {
    setForId(partner.id)
    setLines(items.length ? items.map(({ id: _id, partner_id: _p, ...l }) => l) : [emptyLine(vat)])
  }
  const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const valid = lines.filter((l) => l.description.trim() && l.quantity > 0)
  const sum = itemsTotal(valid)
  const save = useMutation({
    mutationFn: () => saveRecurring(client.id, partner!.id, valid.map((l) => ({ ...l, description: l.description.trim() }))),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['client', client.id, 'recurring'] })
      setForId(null)
      onClose()
    },
  })
  const cell = 'h-10 w-full rounded-lg border border-field px-2'

  return (
    <Dialog
      open={Boolean(partner)}
      onClose={() => (setForId(null), onClose())}
      title={`Artikujt e rregullt – ${partner?.name ?? ''}`}
      subtitle="Çmimet pa TVSH, si në faturë. Ruhen për çdo muaj; ndryshimi vlen për faturat e ardhshme."
      width="md:max-w-[860px]"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-3">
          {save.error && <span className="mr-auto text-sm text-warn-700">{(save.error as Error).message}</span>}
          <span className="mr-auto text-sm">
            Gjithsej me TVSH <strong className="tabular-nums">{formatEUR(sum.total)}</strong> <span className="text-muted">(baza {formatEUR(sum.base)})</span>
          </span>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-sm">
          <thead>
            <tr className="text-left text-[12px] font-semibold text-muted">
              <th className="px-1 pb-2">Përshkrimi</th>
              <th className="w-[90px] px-1 pb-2">Njësia</th>
              <th className="w-[90px] px-1 pb-2 text-right">Sasia</th>
              <th className="w-[120px] px-1 pb-2 text-right">Çmimi pa TVSH</th>
              <th className="w-[80px] px-1 pb-2 text-right">Zbr. %</th>
              <th className="w-[100px] px-1 pb-2">TVSH</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="px-1 py-1">
                  <input className={cell} value={l.description} placeholder="p.sh. Mirëmbajtja mujore" onChange={(e) => set(i, { description: e.target.value })} />
                </td>
                <td className="px-1 py-1">
                  <input className={cell} value={l.unit} onChange={(e) => set(i, { unit: e.target.value })} />
                </td>
                <td className="px-1 py-1">
                  <DecimalInput bare className={`${cell} text-right`} allowNegative={false} value={l.quantity} onValue={(v) => set(i, { quantity: v })} />
                </td>
                <td className="px-1 py-1">
                  <DecimalInput bare className={`${cell} text-right`} allowNegative={false} decimals={2} value={l.unit_price} onValue={(v) => set(i, { unit_price: v })} />
                </td>
                <td className="px-1 py-1">
                  <DecimalInput bare className={`${cell} text-right`} allowNegative={false} value={l.discount_pct} onValue={(v) => set(i, { discount_pct: Math.min(100, v) })} />
                </td>
                <td className="px-1 py-1">
                  <Select aria-label="TVSH" value={l.vat_code} onChange={(e) => set(i, { vat_code: e.target.value as VatCode })} options={VAT_OPTIONS} />
                </td>
                <td className="px-1 py-1 text-right">
                  <button type="button" title="Hiqe rreshtin" className="rounded-lg p-2 text-muted hover:bg-[#F7F8FA] hover:text-warn-700" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="secondary" size="sm" className="mt-3" onClick={() => setLines([...lines, emptyLine(vat)])}>
        <Plus className="h-4 w-4" /> Shto artikull
      </Button>
      {lines.length > 0 && !valid.length && <p className="mt-2 text-xs text-muted">Pa asnjë artikull të plotë, klienti hiqet nga faturimi i rregullt.</p>}
    </Dialog>
  )
}
