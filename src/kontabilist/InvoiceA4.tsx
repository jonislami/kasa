import type { ReactNode } from 'react'
import { formatDecimal } from '@/lib/decimal'
import type { Client, DocDetail } from './api'
import type { Brand } from './brand'

/** 31.10.2026 (pure: this component is also drawn outside the browser, in checks). */
const formatDay = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const nf2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 1.234,50 € */
export const money = (v: number) => `${nf2.format(v)} €`
/** Unit price: 2 decimals, up to 4 when the price has them (12,50 · 0,4575). */
const price = (v: number) => formatDecimal(v, 2, false)
const RATE: Record<string, string> = { E: '18%', D: '8%', C: '0%', A: 'E liruar' }
const PAYMENT: Record<string, string> = { cash: 'Kesh', bank: 'Transfer bankar', due: 'Me afat' }

interface Party {
  name: string
  lines: string[]
  /** One line for the foot of the page: address, numbers, contacts. */
  foot: string
}

function sellerOf(c: Client): Party {
  const place = [c.address, c.city].filter(Boolean).join(', ')
  const numbers = [c.nui && `NUI ${c.nui}`, c.fiscal_number && `Nr. fiskal ${c.fiscal_number}`, c.vat_number && `Nr. TVSH ${c.vat_number}`].filter(Boolean).join(' · ')
  const contact = [c.phone, c.email].filter(Boolean).join(' · ')
  return {
    name: c.name,
    lines: [[c.legal_form, c.activity].filter(Boolean).join(' · '), place, numbers, contact].filter(Boolean),
    foot: [c.name, place, numbers, contact].filter(Boolean).join(' · '),
  }
}

function partnerOf(d: DocDetail): Party {
  const lines = [d.partner_address ?? '', [d.partner_nui && `NUI ${d.partner_nui}`, d.partner_vat && `Nr. TVSH ${d.partner_vat}`].filter(Boolean).join(' · ')].filter(Boolean)
  return { name: d.partner_name || '—', lines, foot: [d.partner_name, ...lines].filter(Boolean).join(' · ') }
}

/** Stamp over the signature, as on paper: the signature on the line, the stamp half over it. */
export function StampSignature({ brand, height = 30, className = '' }: { brand?: Brand | null; height?: number; className?: string }) {
  if (!brand?.signature && !brand?.stamp) return <div className={className} style={{ height: `${height}mm` }} />
  return (
    <div className={`relative ${className}`} style={{ height: `${height}mm`, minWidth: `${height * 2.1}mm` }}>
      {brand.signature && (
        <img src={brand.signature} alt="Nënshkrimi" className="absolute bottom-0 left-0 object-contain object-left-bottom" style={{ height: `${height * 0.6}mm`, maxWidth: `${height * 2}mm` }} />
      )}
      {brand.stamp && (
        <img src={brand.stamp} alt="Vula" className="absolute bottom-[1mm] object-contain mix-blend-multiply" style={{ left: `${height * 0.95}mm`, height: `${height}mm`, width: `${height}mm` }} />
      )}
    </div>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <div className="mb-1 text-[8.5pt] font-semibold uppercase tracking-[0.08em] text-[#5F6B7A]">{children}</div>
}

/**
 * The A4 invoice of the program – the same in the preview, the PDF and on paper. On a sale the business is the issuer
 * (its logo at the top, its stamp and signature where the issuer signs); on a purchase the supplier is.
 */
export function InvoiceA4({ d, client, brand }: { d: DocDetail; client: Client; brand?: Brand | null }) {
  const sale = d.kind !== 'purchase'
  const title = d.kind === 'proforma' ? 'Faturë proformë' : d.doc_type === 'credit_note' ? 'Faturë kreditore' : d.doc_type === 'debit_note' ? 'Faturë debitore' : 'Faturë'
  const issuer = sale ? sellerOf(client) : partnerOf(d)
  const customer = sale ? partnerOf(d) : sellerOf(client)
  const logo = sale ? brand?.logo : null
  const base = d.net_e + d.net_d + d.amt_c + d.amt_a
  const vat = d.vat_e + d.vat_d
  const vatRows = (
    [
      ['18%', d.net_e, d.vat_e],
      ['8%', d.net_d, d.vat_d],
      ['0%', d.amt_c, 0],
      ['E liruar', d.amt_a, 0],
    ] as [string, number, number][]
  ).filter(([, b]) => b)
  const partlyPaid = d.kind !== 'proforma' && d.paid > 0 && d.open > 0.004
  const toPay = d.kind === 'proforma' ? d.total : partlyPaid ? d.open : d.total
  const td = 'px-[2.5mm] py-[2mm] align-top'

  return (
    <div className="text-[9.5pt] leading-[1.45] text-[#101828]" style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
      {/* issuer top left; title, number and dates top right */}
      <div className="flex items-start justify-between gap-[8mm]">
        <div className="flex min-w-0 items-start gap-[4mm]">
          {logo && <img src={logo} alt="" className="max-h-[24mm] max-w-[44mm] shrink-0 object-contain" />}
          <div className="min-w-0">
            <div className="text-[13pt] font-bold leading-tight tracking-[-0.01em]">{issuer.name}</div>
            {issuer.lines.map((l) => (
              <div key={l} className="text-[8.5pt] text-[#475467]">
                {l}
              </div>
            ))}
          </div>
        </div>
        <div className="w-[62mm] shrink-0">
          <div className="text-right text-[22pt] font-bold uppercase leading-none tracking-[0.02em] text-brand-600">{title}</div>
          <dl className="mt-[3mm] grid grid-cols-[auto_1fr] gap-x-[4mm] gap-y-[1mm] text-[9pt]">
            <dt className="text-[#5F6B7A]">Nr. i faturës</dt>
            <dd className="text-right text-[11pt] font-bold tabular-nums">{d.doc_no}</dd>
            <dt className="text-[#5F6B7A]">Data e lëshimit</dt>
            <dd className="text-right font-semibold tabular-nums">{formatDay(d.doc_date)}</dd>
            <dt className="text-[#5F6B7A]">Afati i pagesës</dt>
            <dd className="text-right font-semibold tabular-nums">{d.due_date ? formatDay(d.due_date) : 'Me pranim'}</dd>
            {d.kind !== 'proforma' && d.payment !== 'due' && (
              <>
                <dt className="text-[#5F6B7A]">Mënyra e pagesës</dt>
                <dd className="text-right">{PAYMENT[d.payment]}</dd>
              </>
            )}
            {d.ref_doc && (
              <>
                <dt className="text-[#5F6B7A]">Për faturën</dt>
                <dd className="text-right tabular-nums">
                  {d.ref_doc.doc_no} · {formatDay(d.ref_doc.doc_date)}
                </dd>
              </>
            )}
          </dl>
        </div>
      </div>
      <div className="mt-[5mm] h-[0.7mm] bg-brand-600" />

      {/* the customer, below */}
      <div className="mt-[5mm] w-[105mm] rounded-[2mm] bg-[#F4F6F9] px-[4mm] py-[3mm]">
        <Label>{sale ? 'Klienti' : 'Blerësi'}</Label>
        <div className="text-[11pt] font-semibold">{customer.name}</div>
        {customer.lines.map((l) => (
          <div key={l} className="text-[9pt] text-[#475467]">
            {l}
          </div>
        ))}
      </div>

      {/* items */}
      <table className="mt-[7mm] w-full border-collapse text-[9pt]">
        <thead>
          <tr className="bg-[#0F1B2D] text-left text-[8pt] font-semibold uppercase tracking-[0.04em] text-white">
            <th className={`${td} w-[8mm]`}>Nr.</th>
            <th className={td}>Përshkrimi</th>
            <th className={`${td} text-right`}>Sasia</th>
            <th className={td}>Njësia</th>
            <th className={`${td} text-right`}>Çmimi pa TVSH</th>
            <th className={`${td} text-right`}>Zbr.</th>
            <th className={`${td} text-right`}>TVSH</th>
            <th className={`${td} text-right`}>Vlera pa TVSH</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.length > 0 ? (
            d.lines.map((l, i) => (
              <tr key={l.id} className={`border-b border-[#E4E7EC] ${i % 2 ? 'bg-[#F9FAFB]' : ''}`}>
                <td className={`${td} tabular-nums text-[#5F6B7A]`}>{i + 1}</td>
                <td className={`${td} font-medium`}>{l.description}</td>
                <td className={`${td} text-right tabular-nums`}>{formatDecimal(l.quantity, 0, false)}</td>
                <td className={td}>{l.unit}</td>
                <td className={`${td} text-right tabular-nums`}>{price(l.unit_price)}</td>
                <td className={`${td} text-right tabular-nums`}>{l.discount_pct ? `${formatDecimal(l.discount_pct)}%` : ''}</td>
                <td className={`${td} text-right`}>{RATE[l.vat_code]}</td>
                <td className={`${td} text-right font-medium tabular-nums`}>{nf2.format(l.net)}</td>
              </tr>
            ))
          ) : (
            <tr className="border-b border-[#E4E7EC]">
              <td className={`${td} text-[#5F6B7A]`}>1</td>
              <td className={`${td} font-medium`} colSpan={6}>
                {d.description || 'Sipas marrëveshjes'}
              </td>
              <td className={`${td} text-right font-medium tabular-nums`}>{nf2.format(base)}</td>
            </tr>
          )}
        </tbody>
      </table>

      {/* VAT, payment details and totals */}
      <div className="mt-[6mm] grid grid-cols-[1fr_74mm] items-start gap-[8mm]">
        <div>
          {vatRows.length > 0 && (
            <table className="w-full max-w-[95mm] border-collapse text-[8.5pt]">
              <thead>
                <tr className="border-b border-[#D0D5DD] text-left text-[#5F6B7A]">
                  <th className="py-[1.2mm] font-semibold">Norma e TVSH-së</th>
                  <th className="py-[1.2mm] text-right font-semibold">Baza</th>
                  <th className="py-[1.2mm] text-right font-semibold">TVSH</th>
                </tr>
              </thead>
              <tbody>
                {vatRows.map(([r, b, v]) => (
                  <tr key={r} className="border-b border-[#EEF0F3]">
                    <td className="py-[1.2mm]">{r}</td>
                    <td className="py-[1.2mm] text-right tabular-nums">{money(b)}</td>
                    <td className="py-[1.2mm] text-right tabular-nums">{money(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {d.export && <p className="mt-[3mm] text-[8.5pt]">Eksport – i liruar nga TVSH-ja (norma 0%).</p>}
          {sale && (client.iban || client.bank_name) && (
            <div className="mt-[4mm] text-[8.5pt]">
              <Label>Pagesa në llogarinë bankare</Label>
              <div className="font-semibold">{client.bank_name}</div>
              {client.iban && <div className="tabular-nums tracking-[0.02em]">IBAN {client.iban}</div>}
              <div className="text-[#5F6B7A]">Në përshkrimin e pagesës shkruani: Fatura nr. {d.doc_no}</div>
            </div>
          )}
          {d.note && <p className="mt-[3mm] whitespace-pre-line text-[8.5pt]">{d.note}</p>}
        </div>
        <div>
          <div className="flex justify-between py-[1mm]">
            <span className="text-[#5F6B7A]">Vlera pa TVSH</span>
            <span className="tabular-nums">{money(base)}</span>
          </div>
          {d.discount_total > 0 && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#5F6B7A]">Zbritja e përfshirë</span>
              <span className="tabular-nums">{money(d.discount_total)}</span>
            </div>
          )}
          <div className="flex justify-between border-b border-[#D0D5DD] py-[1mm]">
            <span className="text-[#5F6B7A]">TVSH</span>
            <span className="tabular-nums">{money(vat)}</span>
          </div>
          <div className="flex justify-between py-[1.5mm] font-semibold">
            <span>Totali</span>
            <span className="tabular-nums">{money(d.total)}</span>
          </div>
          {partlyPaid && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#5F6B7A]">Paguar</span>
              <span className="tabular-nums">−{money(d.paid)}</span>
            </div>
          )}
          <div className="mt-[2mm] rounded-[2mm] bg-brand-600 px-[4mm] py-[3mm] text-white">
            <div className="text-[8pt] font-semibold uppercase tracking-[0.08em] opacity-90">Totali për pagesë</div>
            <div className="text-[18pt] font-bold leading-tight tabular-nums">{money(toPay)}</div>
          </div>
        </div>
      </div>

      {/* signatures: the issuer's stamp and signature come from the business profile */}
      <div className="mt-[12mm] grid grid-cols-2 gap-[20mm] break-inside-avoid">
        <div>
          <Label>Lëshuesi</Label>
          <div className="text-[9pt] font-semibold">{issuer.name}</div>
          <StampSignature brand={sale ? brand : null} height={32} />
          <div className="border-t border-[#101828] pt-[1mm] text-[8pt] text-[#5F6B7A]">Nënshkrimi dhe vula</div>
        </div>
        <div>
          <Label>Pranuesi</Label>
          <div className="text-[9pt] font-semibold">{customer.name}</div>
          <div style={{ height: '32mm' }} />
          <div className="border-t border-[#101828] pt-[1mm] text-[8pt] text-[#5F6B7A]">Nënshkrimi</div>
        </div>
      </div>

      <div className="mt-[10mm] border-t border-[#E4E7EC] pt-[2mm] text-center text-[7.5pt] text-[#667085]">
        {issuer.foot}
      </div>
    </div>
  )
}
