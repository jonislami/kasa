import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRightLeft, ChevronDown, FileMinus2, FilePlus2, Mail, MoreHorizontal, PackagePlus, Paperclip, Pencil, Printer, Trash2, Upload, Wallet } from 'lucide-react'
import { Badge, Button, Dialog, Input, Select } from '@/components/ui'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { formatKosovoDateTime, kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import { formatDay } from '@/features/accounting/api'
import { A4Preview } from './A4Preview'
import { useBrand } from './brand'
import { InvoiceA4 } from './InvoiceA4'
import { DocEmailHistory, InvoiceEmailDialog } from './InvoiceEmailDialog'
import { DocLinesStockDialog } from './InvoiceStockDialog'
import { isVatInvoice } from './invoiceVat'
import { useCan } from './perms'
import { PAY_TONE_CLASS, payState } from './today'
import {
  categoryLabel,
  convertProforma,
  deleteDoc,
  deleteDocFile,
  deletePayment,
  DOC_TYPE_LABELS,
  fetchAccounts,
  fetchDocDetail,
  openDocFile,
  savePayment,
  uploadDocFile,
  type Client,
  type DocDetail as Detail,
  type InvoiceInput,
} from './api'

const HISTORY: Record<string, string> = {
  create: 'U krijua',
  scan: 'U skanua me AI dhe u konfirmua',
  update: 'U ndryshua',
  payment: 'Pagesë',
  payment_deleted: 'Pagesa u fshi',
  converted: 'U kthye në faturë',
  file: 'Skedar i bashkëngjitur',
  correction_deleted: 'Fatura korrigjuese u fshi',
}

/** A saved document as the editor's input (to change it). */
export const docToInput = (x: Detail, companyVat: boolean): InvoiceInput => ({
  id: x.id,
  kind: x.kind,
  doc_type: x.doc_type,
  ref_doc_id: x.ref_doc_id,
  category: x.category,
  doc_date: x.doc_date,
  due_date: x.due_date,
  doc_no: x.doc_no,
  partner_id: x.partner_id,
  partner_name: x.partner_name,
  partner_nui: x.partner_nui,
  partner_vat: x.partner_vat,
  description: x.description,
  note: x.note,
  export: x.export,
  vat_deductible: x.vat_nd === 0,
  vat_flag: x.vat_flag ?? 'none',
  atk_category: x.atk_category ?? null,
  pay_account_id: x.pay_account_id ?? null,
  supply_date: x.supply_date ?? null,
  supply_kind: x.supply_kind ?? null,
  vat_legal_ref: x.vat_legal_ref ?? null,
  seller_vat: x.kind === 'purchase' ? null : isVatInvoice(x, companyVat),
  lines: x.lines.map((l) => ({ description: l.description, unit: l.unit, quantity: l.quantity, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_code: l.vat_code, category_code: l.category_code ?? null })),
  // amounts are stored with the sign of the document; the editor works with positive numbers
  net_e: Math.abs(x.net_e),
  vat_e: Math.abs(x.vat_e) + (x.vat_nd && x.net_e ? Math.abs(x.vat_nd) : 0),
  net_d: Math.abs(x.net_d),
  vat_d: Math.abs(x.vat_d) + (x.vat_nd && !x.net_e ? Math.abs(x.vat_nd) : 0),
  amt_c: Math.abs(x.amt_c),
  amt_a: Math.abs(x.amt_a),
})

export const statusTone = (s: string | null) => (s === 'paid' || s === 'applied' ? 'success' : s === 'partial' ? 'amber' : 'warn') as 'success' | 'amber' | 'warn'

/** One document: lines, totals, payments, corrections, files, history; print / PDF. */
export function DocDetailDialog({
  docId,
  client,
  onClose,
  onEdit,
  onChanged,
}: {
  docId: string | null
  client: Client
  onClose: () => void
  onEdit: (inv: InvoiceInput) => void
  onChanged: () => void
}) {
  const qc = useQueryClient()
  const doc = useQuery({ queryKey: ['doc', docId], queryFn: () => fetchDocDetail(docId!), enabled: Boolean(docId) })
  const d = doc.data
  const [pay, setPay] = useState<{ amount: string; date: string; method: 'cash' | 'bank'; account: string; reference: string } | null>(null)
  const accounts = useQuery({ queryKey: ['client', client.id, 'accounts'], queryFn: () => fetchAccounts(client.id), enabled: Boolean(docId) })
  const accList = (accounts.data ?? []).filter((a) => a.active)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [preview, setPreview] = useState(false)
  const [emailing, setEmailing] = useState(false)
  const [stocking, setStocking] = useState(false)
  const [more, setMore] = useState(false)
  const can = useCan()
  const brand = useBrand(client.id)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setPay(null)
    setConfirmDelete(false)
    setMore(false)
  }, [docId])

  const refresh = () => {
    void doc.refetch()
    onChanged()
  }
  const addPay = useMutation({
    mutationFn: () =>
      savePayment({
        doc_id: d!.id,
        amount: parseDecimal(pay!.amount),
        pay_date: pay!.date,
        method: pay!.method,
        account_id: pay!.account || null,
        reference: pay!.reference || undefined,
      }),
    onSuccess: () => {
      setPay(null)
      refresh()
    },
  })
  const delPay = useMutation({ mutationFn: deletePayment, onSuccess: refresh })
  const upload = useMutation({ mutationFn: (file: File) => uploadDocFile(client.id, d!.id, file), onSuccess: refresh })
  const delFile = useMutation({ mutationFn: deleteDocFile, onSuccess: refresh })
  const convert = useMutation({
    mutationFn: () => convertProforma(d!.id),
    onSuccess: () => {
      refresh()
      void qc.invalidateQueries({ queryKey: ['client', client.id] })
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteDoc(d!.id),
    onSuccess: () => {
      onChanged()
      onClose()
    },
  })

  const toInput = (x: Detail) => docToInput(x, client.vat_registered)
  const correction = (type: 'credit_note' | 'debit_note') =>
    d &&
    onEdit({
      kind: d.kind,
      doc_type: type,
      ref_doc_id: d.id,
      category: d.category,
      doc_date: kosovoDateISO(),
      partner_id: d.partner_id,
      partner_name: d.partner_name,
      partner_nui: d.partner_nui,
      description: `${DOC_TYPE_LABELS[type]} për faturën ${d.doc_no ?? ''}`,
      lines: type === 'credit_note' ? d.lines.map((l) => ({ description: l.description, unit: l.unit, quantity: l.quantity, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_code: l.vat_code })) : [],
      net_e: 0,
      vat_e: 0,
      net_d: 0,
      vat_d: 0,
      amt_c: 0,
      amt_a: 0,
    })

  const open = d ? Math.round(d.open * 100) / 100 : 0
  const canPay = d && d.kind !== 'proforma' && !(d.doc_type === 'credit_note' && d.ref_doc_id) && Math.abs(open) >= 0.01 && can('payments.edit')
  // 0065: correcting / issuing a sale and registering a purchase are separate permissions
  const canWrite = d?.kind === 'purchase' ? can('purchases.edit') : can('sales.correct')
  const canIssue = d?.kind === 'purchase' ? can('purchases.edit') : can('sales.issue')
  const today = kosovoDateISO()
  const st = d ? payState(d, today) : null
  // a sale of a company outside VAT: no rates, no VAT codes to show
  const noVat = Boolean(d && d.kind !== 'purchase' && !isVatInvoice(d, client.vat_registered))
  const startPay = () => {
    if (!d) return
    // the money goes, by default, into the account written on the invoice
    const acc = accList.find((a) => a.id === d.pay_account_id) ?? accList.find((a) => a.kind === 'bank') ?? accList[0]
    setPay({ amount: formatDecimal(Math.abs(open), 2), date: today, method: acc?.kind ?? 'bank', account: acc?.id ?? '', reference: '' })
  }
  const otherActions: { label: string; icon: typeof Trash2; onClick: () => void; danger?: boolean }[] = !d
    ? []
    : [
        ...(d.kind !== 'proforma' && d.doc_type === 'invoice' && canWrite ? [{ label: 'Faturë kreditore', icon: FileMinus2, onClick: () => correction('credit_note') }] : []),
        ...(d.kind !== 'proforma' && d.doc_type === 'invoice' && canIssue ? [{ label: 'Faturë debitore', icon: FilePlus2, onClick: () => correction('debit_note') }] : []),
        ...(d.kind === 'purchase' && d.doc_type === 'invoice' && d.lines.length > 0 && can('inventory.edit', 'purchases.edit') ? [{ label: 'Fute në stok', icon: PackagePlus, onClick: () => setStocking(true) }] : []),
        ...(canWrite ? [{ label: 'Fshi dokumentin', icon: Trash2, onClick: () => setConfirmDelete(true), danger: true }] : []),
      ]

  return (
    <>
      <Dialog
        open={Boolean(docId)}
        onClose={onClose}
        title={d ? `${d.kind === 'proforma' ? 'Proformë' : DOC_TYPE_LABELS[d.doc_type]} ${d.doc_no ?? ''}` : 'Dokumenti'}
        subtitle={d ? categoryLabel(d.kind, d.category) : undefined}
        width="md:max-w-[880px]"
        footer={
          d && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative">
                {otherActions.length > 0 && (
                  <Button variant="ghost" onClick={() => setMore((v) => !v)} aria-expanded={more}>
                    <MoreHorizontal className="h-4 w-4" /> Veprime të tjera <ChevronDown className="h-4 w-4" />
                  </Button>
                )}
                {more && (
                  <div className="absolute bottom-12 left-0 z-50 w-[240px] overflow-hidden rounded-card border border-line bg-white py-1 shadow-pop" onMouseLeave={() => setMore(false)}>
                    {otherActions.map((x) => (
                      <button
                        key={x.label}
                        type="button"
                        onClick={() => {
                          setMore(false)
                          x.onClick()
                        }}
                        className={cn('flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[14px] hover:bg-bg', x.danger && 'border-t border-line text-warn-700')}
                      >
                        <x.icon className="h-4 w-4" /> {x.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {d.kind === 'proforma' && !d.converted_to && canIssue && (
                  <Button variant="secondary" loading={convert.isPending} onClick={() => convert.mutate()}>
                    <ArrowRightLeft className="h-4 w-4" /> Ktheje në faturë
                  </Button>
                )}
                {canWrite && (
                  <Button variant="secondary" onClick={() => onEdit(toInput(d))}>
                    <Pencil className="h-4 w-4" /> Ndrysho
                  </Button>
                )}
                {d.kind === 'sale' && can('sales.email') && (
                  <Button variant="secondary" onClick={() => setEmailing(true)}>
                    <Mail className="h-4 w-4" /> Dërgo me email
                  </Button>
                )}
                <Button variant={canPay ? 'secondary' : 'primary'} onClick={() => setPreview(true)}>
                  <Printer className="h-4 w-4" /> Printo / PDF
                </Button>
              </div>
            </div>
          )
        }
      >
        {!d ? (
          <p className={doc.error ? 'text-sm text-warn-700' : 'py-10 text-center text-muted'}>{doc.error ? (doc.error as Error).message : 'Duke ngarkuar…'}</p>
        ) : (
          <div className="flex flex-col gap-5">
            {/* who, when, until when, status */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-card border border-line px-4 py-3 md:grid-cols-[1fr_2fr_1fr_1fr_1.6fr]">
              <Meta label="Nr. i faturës" value={<span className="tabular-nums">{d.doc_no || '—'}</span>} />
              <Meta label={d.kind === 'purchase' ? 'Furnitori' : 'Klienti'} value={d.partner_name || '—'} sub={d.partner_nui ? `NUI ${d.partner_nui}` : undefined} />
              <Meta label="Data" value={formatDay(d.doc_date)} />
              <Meta label="Afati" value={d.due_date ? formatDay(d.due_date) : 'pa afat'} />
              <Meta
                label="Statusi"
                value={
                  d.kind === 'proforma' ? (
                    d.converted_doc_no ? <Badge tone="success">Kthyer në {d.converted_doc_no}</Badge> : <Badge>Proformë e hapur</Badge>
                  ) : st ? (
                    <span className="flex flex-wrap gap-1">
                      <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS[st.tone === 'late' ? 'neutral' : st.tone])}>{st.tone === 'paid' && st.label === 'E paguar' ? 'E paguar plotësisht' : st.label}</span>
                      {st.late && <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', PAY_TONE_CLASS.late)}>{st.late}</span>}
                    </span>
                  ) : null
                }
              />
            </div>

            {/* Totali · Paguar · Mbeten për pagesë – the main action next to what is left */}
            {d.kind !== 'proforma' && st && (
              <div className="grid gap-2 md:grid-cols-[1fr_1fr_1.6fr]">
                <Money label="Totali" value={formatEUR(d.total)} />
                <Money label="Paguar" value={formatEUR(d.paid)} sub={d.credited !== 0 ? `zbritur me kreditore ${formatEUR(d.credited)}` : undefined} />
                <div className={cn('flex flex-wrap items-center gap-3 rounded-card px-4 py-3', st.tone === 'paid' ? 'bg-[#E7F6EC]' : st.tone === 'late' ? 'bg-warn-100' : 'bg-[#F2F4F7]')}>
                  <div className="min-w-0 flex-1">
                    <div className={cn('text-[12px] font-semibold uppercase tracking-[0.04em]', st.tone === 'paid' ? 'text-[#166534]' : st.tone === 'late' ? 'text-warn-700' : 'text-muted')}>
                      {st.tone === 'paid' ? 'E paguar plotësisht' : st.tone === 'late' ? 'Mbeten · me vonesë' : 'Mbeten për pagesë'}
                    </div>
                    <div className={cn('text-[24px] font-semibold leading-tight tabular-nums', st.tone === 'paid' ? 'text-[#166534]' : st.tone === 'late' ? 'text-warn-700' : 'text-ink')}>{formatEUR(open)}</div>
                  </div>
                  {canPay && !pay && (
                    <Button onClick={startPay}>
                      <Wallet className="h-4 w-4" /> Regjistro pagesë
                    </Button>
                  )}
                </div>
              </div>
            )}

            {pay && (
              <div className="grid gap-2 rounded-card border border-brand-600/40 bg-white p-3 md:grid-cols-[1fr_1fr_1fr_1.5fr_auto] md:items-end">
                <Input label="Shuma" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
                <Input label="Data" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
                {accList.length ? (
                  <Select
                    label="Llogaria"
                    value={pay.account}
                    onChange={(e) => {
                      const a = accList.find((x) => x.id === e.target.value)
                      setPay({ ...pay, account: e.target.value, method: a?.kind ?? pay.method })
                    }}
                    options={accList.map((a) => ({ value: a.id, label: a.name }))}
                  />
                ) : (
                  <Select label="Mënyra" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as 'cash' | 'bank' })} options={[{ value: 'bank', label: 'Bankë' }, { value: 'cash', label: 'Kesh' }]} />
                )}
                <Input label="Referenca" value={pay.reference} placeholder="nr. i transferit" onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => setPay(null)}>
                    Anulo
                  </Button>
                  <Button loading={addPay.isPending} onClick={() => addPay.mutate()}>
                    Ruaj pagesën
                  </Button>
                </div>
                {addPay.error && <p className="text-sm text-warn-700 md:col-span-5">{(addPay.error as Error).message}</p>}
              </div>
            )}

            {(d.export || d.vat_nd !== 0 || d.ref_doc || d.doc_type !== 'invoice') && (
              <div className="flex flex-wrap items-center gap-2">
                {d.doc_type !== 'invoice' && <Badge tone="amber">{DOC_TYPE_LABELS[d.doc_type]}</Badge>}
                {d.export && <Badge tone="info">Eksport</Badge>}
                {d.vat_nd !== 0 && <Badge tone="amber">TVSH e pazbritshme</Badge>}
                {d.ref_doc && <Badge>për {d.ref_doc.doc_no}</Badge>}
              </div>
            )}

            {d.lines.length > 0 && (
              <div className="overflow-x-auto rounded-card border border-line">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-[#F9FAFB] text-left text-muted">
                    <tr>
                      <th className="px-3 py-2">Përshkrimi</th>
                      <th className="px-2 text-right">Sasia</th>
                      <th className="px-2 text-right">Çmimi</th>
                      <th className="px-2 text-right">Zbr.</th>
                      {!noVat && <th className="px-2">TVSH</th>}
                      <th className="px-3 text-right">Vlera</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.lines.map((l) => (
                      <tr key={l.id} className="border-t border-line">
                        <td className="px-3 py-2">{l.description}</td>
                        <td className="px-2 text-right">
                          {formatDecimal(l.quantity, 0, false)} {l.unit}
                        </td>
                        <td className="px-2 text-right">{formatEUR(l.unit_price)}</td>
                        <td className="px-2 text-right">{l.discount_pct ? `${l.discount_pct}%` : ''}</td>
                        {!noVat && <td className="px-2">{l.vat_code}</td>}
                        <td className="px-3 text-right tabular-nums">{formatEUR(l.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1 text-sm text-muted">
                {d.description && <p>{d.description}</p>}
                {d.note && <p>Shënim: {d.note}</p>}
              </div>
              <div className="rounded-card bg-[#F7F8FA] p-4 text-[15px]">
                <Totals d={d} noVat={noVat} />
              </div>
            </div>

            {/* payments */}
            {d.kind !== 'proforma' && (
              <section>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-semibold">Pagesat</h3>
                  {canPay && !pay && (
                    <Button size="sm" variant="ghost" onClick={startPay}>
                      <Wallet className="h-4 w-4" /> Shto pagesë
                    </Button>
                  )}
                </div>
                {d.payments.length === 0 ? (
                  <p className="text-sm text-muted">{d.payment !== 'due' ? `Shënuar si e paguar me ${d.payment === 'cash' ? 'kesh' : 'bankë'}.` : 'Asnjë pagesë.'}</p>
                ) : (
                  <ul className="divide-y divide-line rounded-card border border-line">
                    {d.payments.map((p) => (
                      <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                        <span className="w-24">{formatDay(p.pay_date)}</span>
                        <span className="flex-1">
                          {p.method === 'cash' ? 'Kesh' : 'Bankë'}
                          {p.reference && <span className="text-muted"> · {p.reference}</span>}
                        </span>
                        <span className="font-medium tabular-nums">{formatEUR(p.amount)}</span>
                        <button type="button" aria-label="Fshi pagesën" onClick={() => delPay.mutate(p.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-warn-100 hover:text-warn-700">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {d.corrections.length > 0 && (
              <section>
                <h3 className="mb-2 font-semibold">Faturat korrigjuese</h3>
                <ul className="divide-y divide-line rounded-card border border-line text-sm">
                  {d.corrections.map((c) => (
                    <li key={c.id} className="flex justify-between px-3 py-2">
                      <span>
                        {DOC_TYPE_LABELS[c.doc_type]} {c.doc_no} · {formatDay(c.doc_date)}
                      </span>
                      <span className="tabular-nums">{formatEUR(c.total)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* files */}
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-semibold">Skedarët (PDF, foto)</h3>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) upload.mutate(file)
                    e.target.value = ''
                  }}
                />
                {can('docs.edit', 'purchases.edit', 'sales.issue', 'sales.correct') && (
                  <Button size="sm" variant="secondary" loading={upload.isPending} onClick={() => fileRef.current?.click()}>
                    <Upload className="h-4 w-4" /> Ngarko
                  </Button>
                )}
              </div>
              {upload.error && <p className="mb-2 text-sm text-warn-700">{(upload.error as Error).message}</p>}
              {d.files_list.length === 0 ? (
                <p className="text-sm text-muted">Bashkëngjit faturën origjinale ose dëshminë e shpenzimit.</p>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {d.files_list.map((f) => (
                    <li key={f.id} className="flex items-center gap-1 rounded-ctl border border-line pl-3 text-sm">
                      <Paperclip className="h-4 w-4 text-muted" />
                      <button type="button" className="py-2 text-brand-600 hover:underline" onClick={() => void openDocFile(f.path).then((url) => window.open(url, '_blank', 'noopener'))}>
                        {f.file_name}
                      </button>
                      <button type="button" aria-label="Fshi skedarin" onClick={() => delFile.mutate(f.id)} className="inline-flex h-9 w-9 items-center justify-center text-muted hover:text-warn-700">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {d.kind === 'sale' && <DocEmailHistory docId={d.id} />}

            {d.history.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-semibold">Historiku i ndryshimeve ({d.history.length})</summary>
                <ul className="mt-2 flex flex-col gap-1 text-muted">
                  {d.history.map((h, i) => (
                    <li key={i}>
                      {formatKosovoDateTime(h.created_at)} · {HISTORY[h.action] ?? h.action}
                      {h.details?.amount != null && ` ${formatEUR(Number(h.details.amount))}`}
                      {h.details?.total != null && h.action !== 'payment' && ` · ${formatEUR(Number(h.details.total))}`}
                      {h.details?.invoice != null && ` ${String(h.details.invoice)}`}
                      {h.user_name && ` · ${h.user_name}`}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </Dialog>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Të fshihet dokumenti?"
        width="md:max-w-[440px]"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Anulo
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
              Fshije
            </Button>
          </div>
        }
      >
        <p className="text-[15px]">
          {d?.doc_no} · {d?.partner_name} · <strong>{d && formatEUR(d.total)}</strong>. Fshihen edhe pagesat dhe skedarët e lidhur. Për një faturë të dhënë klientit, përdor më mirë një faturë kreditore.
        </p>
        {remove.error && <p className="mt-3 text-sm text-warn-700">{(remove.error as Error).message}</p>}
      </Dialog>

      {d && d.kind === 'sale' && (
        <InvoiceEmailDialog
          open={emailing}
          onClose={() => setEmailing(false)}
          d={d}
          client={client}
          brand={brand.data}
          account={(accounts.data ?? []).find((a) => a.id === d.pay_account_id) ?? null}
        />
      )}
      {d && d.kind === 'purchase' && <DocLinesStockDialog open={stocking} onClose={() => setStocking(false)} client={client} docId={d.id} />}
      {d && (
        <A4Preview open={preview} onClose={() => setPreview(false)} title={`${d.kind === 'purchase' ? 'Fatura e blerjes' : d.kind === 'proforma' ? 'Proforma' : 'Fatura'} ${d.doc_no ?? ''}`} subtitle="Kështu del në PDF dhe në letër (A4).">
          <InvoiceA4 d={d} client={client} brand={brand.data} account={(accounts.data ?? []).find((a) => a.id === d.pay_account_id) ?? null} />
        </A4Preview>
      )}
    </>
  )
}

function Meta({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">{label}</div>
      <div className="truncate text-[15px] font-semibold text-ink">{value}</div>
      {sub && <div className="truncate text-[12px] text-muted">{sub}</div>}
    </div>
  )
}

function Money({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-card border border-line px-4 py-3">
      <div className="text-[12px] font-semibold uppercase tracking-[0.04em] text-muted">{label}</div>
      <div className="text-[24px] font-semibold leading-tight tabular-nums text-ink">{value}</div>
      {sub && <div className="text-[12px] text-muted">{sub}</div>}
    </div>
  )
}

function Totals({ d, noVat }: { d: Detail; noVat?: boolean }) {
  const rows: [string, number][] = [
    ['Baza 18%', d.net_e],
    ['TVSH 18%', d.vat_e],
    ['Baza 8%', d.net_d],
    ['TVSH 8%', d.vat_d],
    ['0%', d.amt_c],
    ['E liruar', d.amt_a],
    ['TVSH e pazbritshme', d.vat_nd],
  ]
  return (
    <>
      {rows
        .filter(([, v]) => v && !noVat)
        .map(([l, v]) => (
          <div key={l} className="flex justify-between py-0.5">
            <span className="text-muted">{l}</span>
            <span className="tabular-nums">{formatEUR(v)}</span>
          </div>
        ))}
      {d.discount_total > 0 && (
        <div className="flex justify-between py-0.5 text-muted">
          <span>Zbritja e përfshirë</span>
          <span className="tabular-nums">{formatEUR(d.discount_total)}</span>
        </div>
      )}
      <div className="mt-2 flex justify-between border-t border-line pt-2 font-semibold">
        <span>Totali</span>
        <span className="tabular-nums">{formatEUR(d.total)}</span>
      </div>
    </>
  )
}
