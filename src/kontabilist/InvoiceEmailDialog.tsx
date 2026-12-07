import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, Send } from 'lucide-react'
import { Badge, Button, Dialog, Input } from '@/components/ui'
import { formatKosovoDateTime } from '@/lib/clock'
import { formatEUR } from '@/lib/money'
import type { Brand } from './brand'
import { InvoiceA4 } from './InvoiceA4'
import { DailyNotMigrated, fetchDocEmailDefault, fetchDocEmailLog, sendInvoiceEmail, type DocEmail } from './daily'
import { EmailNotConfigured } from './notify'
import { bytesToBase64, elementToPdf } from './pdf'
import type { Client, DocDetail, MoneyAccount } from './api'

const STATUS: Record<DocEmail['status'], { label: string; tone: 'success' | 'warn' | 'amber' | 'neutral' }> = {
  sent: { label: 'Dërguar', tone: 'success' },
  failed: { label: 'Dështoi', tone: 'warn' },
  queued: { label: 'Në dërgim', tone: 'amber' },
  skipped: { label: 'Nuk u dërgua', tone: 'neutral' },
}

const split = (s: string) =>
  s
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean)
const valid = (e: string) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(e)

/** The sending history of a sales invoice (date, address, status) – shown on the invoice. */
export function DocEmailHistory({ docId }: { docId: string }) {
  const log = useQuery({ queryKey: ['doc-email', docId], queryFn: () => fetchDocEmailLog(docId), retry: false })
  if (!log.data?.length) return null
  return (
    <section>
      <h3 className="mb-2 font-semibold">Dërgimet me email</h3>
      <ul className="flex flex-col gap-1.5 text-sm">
        {log.data.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS[l.status].tone}>{STATUS[l.status].label}</Badge>
            <span className="tabular-nums text-muted">{formatKosovoDateTime(l.created_at)}</span>
            <span className="break-all">{l.recipients.join(', ')}</span>
            {l.sent_by_name && <span className="text-muted">· {l.sent_by_name}</span>}
            {l.error && <span className="w-full text-xs text-warn-700">{l.error}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * "Dërgo me email": the address comes from the customer's card (it can be checked or changed), the invoice goes
 * as a PDF attachment – the same A4 sheet as "Printo / PDF".
 */
export function InvoiceEmailDialog({
  open,
  onClose,
  d,
  client,
  brand,
  account,
}: {
  open: boolean
  onClose: () => void
  d: DocDetail
  client: Client
  brand: Brand | undefined
  account: MoneyAccount | null
}) {
  const qc = useQueryClient()
  const sheet = useRef<HTMLDivElement>(null)
  const def = useQuery({ queryKey: ['doc-email-default', d.id], queryFn: () => fetchDocEmailDefault(d.id), enabled: open, retry: false })
  const [to, setTo] = useState('')
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!open) return
    setDone(false)
    setMessage('')
  }, [open, d.id])
  useEffect(() => {
    if (open) setTo(def.data ?? '')
  }, [open, def.data])

  const list = split(to)
  const bad = list.find((e) => !valid(e))
  const label = d.doc_type === 'credit_note' ? 'Nota kreditore' : 'Fatura'
  const fileName = `${label.replace(' ', '-').toLowerCase()}-${(d.doc_no ?? 'pa-numer').replace(/[^\w.-]+/g, '-')}.pdf`

  const send = useMutation({
    mutationFn: async () => {
      if (!sheet.current) throw new Error('Fatura nuk u përgatit')
      const pdf = await elementToPdf(sheet.current)
      await sendInvoiceEmail(d.id, list, message.trim(), { filename: fileName, base64: bytesToBase64(pdf) })
    },
    onSuccess: () => setDone(true),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['doc-email', d.id] }),
  })

  const err = send.error ?? def.error
  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title={`Dërgo me email – ${label} ${d.doc_no ?? ''}`}
        subtitle={`${d.partner_name ?? ''} · ${formatEUR(d.total)}`}
        width="md:max-w-[560px]"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              {done ? 'Mbyll' : 'Anulo'}
            </Button>
            {!done && (
              <Button loading={send.isPending} disabled={!list.length || Boolean(bad) || list.length > 5} onClick={() => send.mutate()}>
                <Send className="h-4 w-4" /> Dërgo
              </Button>
            )}
          </div>
        }
      >
        {done ? (
          <div className="flex items-start gap-3 rounded-ctl bg-brand-100 px-4 py-3 text-brand-600">
            <Mail className="mt-0.5 h-5 w-5 shrink-0" />
            <p className="text-sm">
              {label} u dërgua te <b>{list.join(', ')}</b> me PDF-në bashkëngjitur. Dërgimi u shënua te historiku i faturës.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Input
              label="Email-i i klientit"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder={def.isLoading ? 'Duke kërkuar te kartela e klientit…' : 'emri@kompania.com'}
              hint={
                bad
                  ? `“${bad}” nuk është adresë e saktë`
                  : list.length > 5
                    ? 'Deri në 5 adresa'
                    : def.data
                      ? 'Nga kartela e klientit – mund ta ndryshoni ose të shtoni adresa të tjera (me presje).'
                      : 'Klienti nuk ka email te kartela – shkruajeni këtu (mund ta shtoni edhe te Klientët dhe furnitorët).'
              }
            />
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Mesazhi (opsional)</span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                maxLength={2000}
                placeholder={`Përshëndetje, në shtojcë gjeni faturën ${d.doc_no ?? ''}. Faleminderit!`}
                className="rounded-ctl border border-field px-3 py-2.5 focus:border-brand-600 focus:outline-none"
              />
            </label>
            <p className="text-xs text-muted">
              Bashkëngjitet: <b>{fileName}</b> (e njëjta faturë A4 si te “Printo / PDF”). Email-i del me emrin e {client.name}
              {client.email ? `; përgjigjet shkojnë te ${client.email}` : ''}.
            </p>
          </div>
        )}
        {err && (
          <p className="mt-3 text-sm text-warn-700">
            {err instanceof EmailNotConfigured || err instanceof DailyNotMigrated ? err.message : (err as Error).message}
          </p>
        )}
      </Dialog>
      {open &&
        createPortal(
          <div aria-hidden style={{ position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' }}>
            <div ref={sheet} className="w-[210mm] bg-white p-[12mm] font-[Inter] text-[12px] leading-relaxed text-black">
              <InvoiceA4 d={d} client={client} brand={brand} account={account} />
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
