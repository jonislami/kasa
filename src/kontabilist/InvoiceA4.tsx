import type { ReactNode } from 'react'
import { formatDecimal } from '@/lib/decimal'
import { amountWords } from './amountWords'
import { formatIban } from './banks'
import type { Client, DocDetail } from './api'
import type { Brand } from './brand'

/** 31.10.2026 (pure: this component is also drawn outside the browser, in checks). */
const formatDay = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const nf2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 1.234,50 € */
export const money = (v: number) => `${nf2.format(v)} €`
/** Unit price: 2 decimals, up to 4 when the price has them (12,50 · 0,4575). */
const price = (v: number) => formatDecimal(v, 2, false)
const RATE: Record<string, string> = { E: '18%', D: '8%', C: '0%', A: 'Lir.' }
const PAYMENT: Record<string, string> = { cash: 'Kesh', bank: 'Transfer bankar', due: 'Transfer bankar' }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

interface Party {
  name: string
  /** Label → value rows for the party box. */
  rows: [string, string][]
  address: string
  contact: string
}

function sellerOf(c: Client): Party {
  return {
    name: c.name,
    address: [c.address, c.city].filter(Boolean).join(', '),
    contact: [c.phone, c.email].filter(Boolean).join(' · '),
    rows: (
      [
        ['NUI', c.nui],
        ['Nr. fiskal', c.fiscal_number],
        ['Nr. TVSH', c.vat_number],
      ] as [string, string | null][]
    ).filter((r): r is [string, string] => Boolean(r[1])),
  }
}

function partnerOf(d: DocDetail): Party {
  return {
    name: d.partner_name || '—',
    address: d.partner_address ?? '',
    contact: '',
    rows: (
      [
        ['NUI', d.partner_nui],
        ['Nr. TVSH', d.partner_vat],
      ] as [string, string | null][]
    ).filter((r): r is [string, string] => Boolean(r[1])),
  }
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

function Caption({ children }: { children: ReactNode }) {
  return <div className="text-[7pt] font-semibold uppercase tracking-[0.12em] text-[#6B7280]">{children}</div>
}

function PartyBox({ caption, p }: { caption: string; p: Party }) {
  return (
    <div className="border-t-[0.6mm] border-[#111827] pt-[2.5mm]">
      <Caption>{caption}</Caption>
      <div className="mt-[1.5mm] text-[11pt] font-semibold leading-snug text-[#111827]">{p.name}</div>
      {p.address && <div className="text-[8.5pt] text-[#374151]">{p.address}</div>}
      {p.rows.length > 0 && (
        <div className="mt-[1mm] text-[8.5pt] text-[#374151]">
          {p.rows.map(([k, v]) => (
            <span key={k} className="mr-[4mm] inline-block">
              <span className="text-[#6B7280]">{k}</span> <span className="tabular-nums">{v}</span>
            </span>
          ))}
        </div>
      )}
      {p.contact && <div className="text-[8.5pt] text-[#374151]">{p.contact}</div>}
    </div>
  )
}

/**
 * The A4 invoice of the program – the same in the preview, the PDF and on paper. On a sale the business is the issuer
 * (its logo at the top, its stamp and signature where the issuer signs); on a purchase the supplier is.
 */
export function InvoiceA4({ d, client, brand, account }: { d: DocDetail; client: Client; brand?: Brand | null; account?: { bank_name: string | null; iban: string | null } | null }) {
  const sale = d.kind !== 'purchase'
  const title = d.kind === 'proforma' ? 'Faturë proformë' : d.doc_type === 'credit_note' ? 'Faturë kreditore' : d.doc_type === 'debit_note' ? 'Faturë debitore' : 'Faturë'
  const issuer = sale ? sellerOf(client) : partnerOf(d)
  const customer = sale ? partnerOf(d) : sellerOf(client)
  const logo = sale ? brand?.logo : null
  const base = d.net_e + d.net_d + d.amt_c + d.amt_a
  const vatRows = (
    [
      ['TVSH 18%', d.net_e, d.vat_e],
      ['TVSH 8%', d.net_d, d.vat_d],
      ['Norma 0%', d.amt_c, 0],
      ['E liruar nga TVSH', d.amt_a, 0],
    ] as [string, number, number][]
  ).filter(([, b]) => b)
  const partlyPaid = d.kind !== 'proforma' && d.paid > 0 && d.open > 0.004
  const toPay = d.kind === 'proforma' ? d.total : partlyPaid ? d.open : d.total
  // the bank account chosen on the invoice; older invoices: the bank in the company's details
  const bankName = (account ? account.bank_name : client.bank_name)?.trim() || null
  const rawIban = (account ? account.iban : client.iban)?.trim() || null
  const iban = rawIban ? formatIban(rawIban) : null
  const bank = sale && (iban || bankName)
  const th = 'px-[2mm] py-[2mm] text-[7pt] font-semibold uppercase tracking-[0.08em] text-[#4B5563]'
  const td = 'px-[2mm] py-[2.2mm] align-top'

  return (
    <div className="flex min-h-[262mm] flex-col text-[9pt] leading-[1.45] text-[#111827]" style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}>
      {/* header: issuer on the left; title, number and dates on the right */}
      <div className="flex items-start justify-between gap-[10mm]">
        <div className="min-w-0">
          {logo && <img src={logo} alt="" className="mb-[3mm] max-h-[22mm] max-w-[55mm] object-contain object-left" />}
          <div className="text-[14pt] font-bold leading-tight tracking-[-0.01em]">{issuer.name}</div>
          {issuer.address && <div className="mt-[0.5mm] text-[8.5pt] text-[#4B5563]">{issuer.address}</div>}
          {issuer.rows.length > 0 && (
            <div className="text-[8.5pt] text-[#4B5563]">
              {issuer.rows.map(([k, v]) => (
                <span key={k} className="mr-[4mm] inline-block">
                  {k} <span className="tabular-nums text-[#111827]">{v}</span>
                </span>
              ))}
            </div>
          )}
          {issuer.contact && <div className="text-[8.5pt] text-[#4B5563]">{issuer.contact}</div>}
        </div>
        <div className="w-[66mm] shrink-0">
          <div className="text-right text-[24pt] font-light uppercase leading-none tracking-[0.12em] text-[#111827]">{title}</div>
          <table className="mt-[4mm] w-full border-collapse text-[8.5pt]">
            <tbody>
              {(
                [
                  ['Nr. i faturës', d.doc_no ?? '', true],
                  ['Data e lëshimit', formatDay(d.doc_date), false],
                  ['Afati i pagesës', d.due_date ? formatDay(d.due_date) : 'Me pranim', true],
                  ...(d.ref_doc ? ([['Për faturën', `${d.ref_doc.doc_no} · ${formatDay(d.ref_doc.doc_date)}`, false]] as [string, string, boolean][]) : []),
                ] as [string, string, boolean][]
              ).map(([k, v, strong], i) => (
                <tr key={k} className={i % 2 ? '' : 'bg-[#F3F4F6]'}>
                  <td className="px-[3mm] py-[1.6mm] text-[#4B5563]">{k}</td>
                  <td className={`px-[3mm] py-[1.6mm] text-right tabular-nums ${strong ? 'font-bold' : 'font-medium'}`}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* the customer and the payment details, below */}
      <div className="mt-[9mm] grid grid-cols-2 gap-[10mm]">
        <PartyBox caption={sale ? 'Faturuar për' : 'Blerësi'} p={customer} />
        <div className="border-t-[0.6mm] border-[#111827] pt-[2.5mm]">
          <Caption>Detajet e pagesës</Caption>
          <dl className="mt-[1.5mm] grid grid-cols-[auto_1fr] gap-x-[4mm] gap-y-[0.6mm] text-[8.5pt]">
            <dt className="text-[#6B7280]">Mënyra</dt>
            <dd className="text-[#111827]">{d.kind === 'proforma' ? 'Transfer bankar' : PAYMENT[d.payment]}</dd>
            {bank && bankName && (
              <>
                <dt className="text-[#6B7280]">Banka</dt>
                <dd className="text-[#111827]">{bankName}</dd>
              </>
            )}
            {bank && iban && (
              <>
                <dt className="text-[#6B7280]">IBAN</dt>
                <dd className="font-medium tabular-nums tracking-[0.03em] text-[#111827]">{iban}</dd>
              </>
            )}
            <dt className="text-[#6B7280]">Referenca</dt>
            <dd className="text-[#111827]">Fatura nr. {d.doc_no}</dd>
            <dt className="text-[#6B7280]">Shuma</dt>
            <dd className="font-bold tabular-nums text-[#111827]">{money(toPay)}</dd>
          </dl>
        </div>
      </div>

      {/* items */}
      <table className="mt-[9mm] w-full border-collapse text-[9pt]">
        <thead>
          <tr className="border-b border-[#9CA3AF] bg-[#F3F4F6] text-left">
            <th className={`${th} w-[8mm]`}>Nr.</th>
            <th className={th}>Përshkrimi</th>
            <th className={`${th} w-[16mm]`}>Njësia</th>
            <th className={`${th} w-[16mm] text-right`}>Sasia</th>
            <th className={`${th} w-[24mm] text-right`}>Çmimi pa TVSH</th>
            <th className={`${th} w-[12mm] text-right`}>Zbr.</th>
            <th className={`${th} w-[12mm] text-right`}>TVSH</th>
            <th className={`${th} w-[26mm] text-right`}>Vlera pa TVSH</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.length > 0 ? (
            d.lines.map((l, i) => (
              <tr key={l.id} className="border-b border-[#E5E7EB]">
                <td className={`${td} tabular-nums text-[#6B7280]`}>{i + 1}</td>
                <td className={`${td} font-medium`}>{l.description}</td>
                <td className={`${td} text-[#374151]`}>{l.unit}</td>
                <td className={`${td} text-right tabular-nums`}>{formatDecimal(l.quantity, 0, false)}</td>
                <td className={`${td} text-right tabular-nums`}>{price(l.unit_price)}</td>
                <td className={`${td} text-right tabular-nums text-[#374151]`}>{l.discount_pct ? `${formatDecimal(l.discount_pct)}%` : '–'}</td>
                <td className={`${td} text-right text-[#374151]`}>{RATE[l.vat_code]}</td>
                <td className={`${td} text-right font-semibold tabular-nums`}>{nf2.format(l.net)}</td>
              </tr>
            ))
          ) : (
            <tr className="border-b border-[#E5E7EB]">
              <td className={`${td} text-[#6B7280]`}>1</td>
              <td className={`${td} font-medium`} colSpan={6}>
                {d.description || 'Sipas marrëveshjes'}
              </td>
              <td className={`${td} text-right font-semibold tabular-nums`}>{nf2.format(base)}</td>
            </tr>
          )}
        </tbody>
      </table>

      {/* VAT summary and amount in words on the left, totals on the right */}
      <div className="mt-[6mm] grid grid-cols-[1fr_72mm] items-start gap-[10mm] break-inside-avoid">
        <div className="text-[8.5pt]">
          {vatRows.length > 0 && (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-[#D1D5DB] text-left">
                  <th className="pb-[1.2mm] text-[7pt] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">Përmbledhja e TVSH-së</th>
                  <th className="pb-[1.2mm] text-right text-[7pt] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">Baza</th>
                  <th className="pb-[1.2mm] text-right text-[7pt] font-semibold uppercase tracking-[0.08em] text-[#6B7280]">TVSH</th>
                </tr>
              </thead>
              <tbody>
                {vatRows.map(([r, b, v]) => (
                  <tr key={r} className="border-b border-[#F3F4F6]">
                    <td className="py-[1.2mm]">{r}</td>
                    <td className="py-[1.2mm] text-right tabular-nums">{money(b)}</td>
                    <td className="py-[1.2mm] text-right tabular-nums">{money(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="mt-[4mm]">
            <Caption>Shuma me fjalë</Caption>
            <div className="mt-[0.8mm] italic text-[#111827]">{cap(amountWords(toPay))}</div>
          </div>
          {d.export && <p className="mt-[3mm] text-[#374151]">Eksport – i liruar nga TVSH-ja (norma 0%).</p>}
          {d.note && <p className="mt-[3mm] whitespace-pre-line text-[#374151]">{d.note}</p>}
        </div>
        <div className="text-[9pt]">
          <div className="flex justify-between py-[1mm]">
            <span className="text-[#4B5563]">Nëntotali pa TVSH</span>
            <span className="tabular-nums">{money(base)}</span>
          </div>
          {d.discount_total > 0 && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#4B5563]">Zbritja e përfshirë</span>
              <span className="tabular-nums">{money(d.discount_total)}</span>
            </div>
          )}
          {d.vat_e !== 0 && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#4B5563]">TVSH 18%</span>
              <span className="tabular-nums">{money(d.vat_e)}</span>
            </div>
          )}
          {d.vat_d !== 0 && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#4B5563]">TVSH 8%</span>
              <span className="tabular-nums">{money(d.vat_d)}</span>
            </div>
          )}
          <div className="mt-[1mm] flex justify-between border-t border-[#D1D5DB] py-[1.5mm] font-semibold">
            <span>Totali i faturës</span>
            <span className="tabular-nums">{money(d.total)}</span>
          </div>
          {partlyPaid && (
            <div className="flex justify-between py-[1mm]">
              <span className="text-[#4B5563]">Paguar</span>
              <span className="tabular-nums">−{money(d.paid)}</span>
            </div>
          )}
          <div className="mt-[2mm] flex items-baseline justify-between rounded-[1.5mm] bg-[#111827] px-[4mm] py-[3.2mm] text-white">
            <span className="text-[8pt] font-semibold uppercase tracking-[0.1em]">Për pagesë</span>
            <span className="text-[15pt] font-bold tabular-nums">{money(toPay)}</span>
          </div>
        </div>
      </div>

      {/* signatures: the issuer's stamp and signature come from the business profile */}
      <div className="mt-[12mm] grid grid-cols-2 gap-[24mm] break-inside-avoid">
        <div>
          <Caption>Për lëshuesin</Caption>
          <div className="mt-[1mm] text-[9pt] font-semibold">{issuer.name}</div>
          <StampSignature brand={sale ? brand : null} height={30} />
          <div className="border-t border-[#111827] pt-[1mm] text-[7.5pt] text-[#6B7280]">Nënshkrimi dhe vula</div>
        </div>
        <div>
          <Caption>Për pranuesin</Caption>
          <div className="mt-[1mm] text-[9pt] font-semibold">{customer.name}</div>
          <div style={{ height: '30mm' }} />
          <div className="border-t border-[#111827] pt-[1mm] text-[7.5pt] text-[#6B7280]">Nënshkrimi</div>
        </div>
      </div>

      {/* foot of the page: who issued it and where to pay */}
      <div className="mt-auto pt-[8mm]">
        <div className="grid grid-cols-3 gap-[6mm] border-t border-[#D1D5DB] pt-[2.5mm] text-[7pt] leading-[1.5] text-[#6B7280]">
          <div>
            <div className="font-semibold text-[#374151]">{issuer.name}</div>
            {issuer.address && <div>{issuer.address}</div>}
          </div>
          <div>
            {issuer.rows.map(([k, v]) => (
              <div key={k}>
                {k} {v}
              </div>
            ))}
          </div>
          <div className="text-right">
            {issuer.contact && <div>{issuer.contact}</div>}
            {bank && iban && <div>{[bankName, `IBAN ${iban}`].filter(Boolean).join(' · ')}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
