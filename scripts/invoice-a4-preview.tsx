// Draws the A4 sales invoice in both formats – company in VAT (faturë tatimore: 18% + 8% + an exempt line) and outside
// VAT (faturë shitjeje pa TVSH) – as one HTML file with the built styles, for checking the layout without data:
//   npm run build:kontabilist && npx tsx --tsconfig tsconfig.app.json scripts/invoice-a4-preview.tsx [out.html]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InvoiceA4 } from '../src/kontabilist/InvoiceA4'
import type { Client, DocDetail } from '../src/kontabilist/api'

// tsx compiles JSX in classic mode: the components need React in scope
;(globalThis as unknown as { React: typeof React }).React = React

const out = resolve(process.argv[2] ?? 'dist-kontabilist/invoice-a4-preview.html')
const css = readdirSync('dist-kontabilist/assets').find((f) => f.endsWith('.css'))

const company = (vat: boolean) =>
  ({
    id: 'c', name: vat ? 'Shembull TVSH SH.P.K.' : 'Shembull B.I.', nui: '810000001', fiscal_number: '600000001', vat_number: vat ? '330000001' : null,
    vat_registered: vat, address: 'Rr. Dëshmorët 10', city: 'Ferizaj', phone: '+383 44 000 000', email: 'info@shembull.test', bank_name: null, iban: null,
  }) as unknown as Client

const line = (id: string, description: string, quantity: number, unit_price: number, vat_code: string, discount_pct = 0) => {
  const net = Math.round(quantity * unit_price * (1 - discount_pct / 100) * 100) / 100
  return { id, description, unit: 'Copë', quantity, unit_price, discount_pct, vat_code, net }
}

const base = {
  id: 'd', kind: 'sale', doc_type: 'invoice', category: 'services', doc_date: '2026-11-30', due_date: '2026-12-15', doc_no: 'F-2026-0012', auto_number: true,
  partner_id: null, partner_name: 'Blerësi Shembull SH.P.K.', partner_nui: '810000002', partner_address: 'Rr. Nëna Terezë 5, Prishtinë', description: null,
  note: null, payment: 'due', ref_doc_id: null, ref_doc_no: null, export: false, vat_nd: 0, discount_total: 0, has_lines: true, converted_to: null, paid: 0,
  credited: 0, pay_status: 'unpaid', overdue_days: null, files: 0, payments: [], corrections: [], ref_doc: null, converted_doc_no: null, files_list: [],
  installments: null, history: [],
}

const vatDoc = {
  ...base, partner_vat: '330000002', vat_flag: 'none', seller_vat: true, supply_date: '2026-11-25', supply_kind: 'supply', vat_legal_ref: 'art27|1.8',
  lines: [line('1', 'Shërbim konsulence', 10, 25, 'E', 10), line('2', 'Libra profesionalë', 4, 12.5, 'D'), line('3', 'Trajnim profesional', 1, 80, 'A')],
  net_e: 225, vat_e: 40.5, net_d: 50, vat_d: 4, amt_c: 0, amt_a: 80, total: 399.5, open: 399.5,
} as unknown as DocDetail

const plainDoc = {
  ...base, partner_vat: null, vat_flag: 'none', seller_vat: false, doc_no: 'F-2026-0013',
  lines: [line('1', 'Riparim kompjuteri', 1, 35, 'A'), line('2', 'Kabllo HDMI', 2, 6.5, 'A')],
  net_e: 0, vat_e: 0, net_d: 0, vat_d: 0, amt_c: 0, amt_a: 48, total: 48, open: 48,
} as unknown as DocDetail

const account = { bank_name: 'ProCredit Bank', iban: 'XK051212012345678906' }
const page = (node: React.ReactElement) => `<div class="print-a4" style="width:210mm;min-height:297mm;padding:14mm;margin:8mm auto;background:#fff;box-shadow:0 1px 6px #0002">${renderToStaticMarkup(node)}</div>`

writeFileSync(
  out,
  `<!doctype html><html lang="sq"><head><meta charset="utf-8"><title>Fatura A4 – dy formatet</title>${css ? `<style>${readFileSync(`dist-kontabilist/assets/${css}`, 'utf8')}</style>` : ''}</head><body style="background:#e5e7eb">` +
    page(<InvoiceA4 d={vatDoc} client={company(true)} account={account} />) +
    page(<InvoiceA4 d={plainDoc} client={company(false)} account={account} />) +
    '</body></html>',
)
console.log(out)
