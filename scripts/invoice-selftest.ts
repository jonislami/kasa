// The amount in words on the invoice ("Shuma me fjalë").
//   npx tsx --tsconfig tsconfig.app.json scripts/invoice-selftest.ts
import { amountWords, numberWords } from '../src/kontabilist/amountWords'
import { formatIban, ibanProblem } from '../src/kontabilist/banks'
import { formatDayDate, parseDayDate, parseMonth } from '../src/components/ui/DateInput'
import { invoiceTitle, isVatInvoice, legalRefText, vatInvoiceProblems, vatNotes } from '../src/kontabilist/invoiceVat'

let failed = 0
const eq = (got: string, want: string) => {
  const ok = got === want
  console.log(`${ok ? '✓' : '✗'} ${want}${ok ? '' : `  (doli: ${got})`}`)
  if (!ok) failed++
}

eq(numberWords(0), 'zero')
eq(numberWords(7), 'shtatë')
eq(numberWords(11), 'njëmbëdhjetë')
eq(numberWords(18), 'tetëmbëdhjetë')
eq(numberWords(20), 'njëzet')
eq(numberWords(21), 'njëzet e një')
eq(numberWords(40), 'dyzet')
eq(numberWords(99), 'nëntëdhjetë e nëntë')
eq(numberWords(100), 'njëqind')
eq(numberWords(118), 'njëqind e tetëmbëdhjetë')
eq(numberWords(305), 'treqind e pesë')
eq(numberWords(1000), 'një mijë')
eq(numberWords(1200), 'një mijë e dyqind')
eq(numberWords(2468), 'dy mijë e katërqind e gjashtëdhjetë e tetë')
eq(numberWords(21000), 'njëzet e një mijë')
eq(numberWords(150350), 'njëqind e pesëdhjetë mijë e treqind e pesëdhjetë')
eq(numberWords(1_000_000), 'një milion')
eq(numberWords(2_500_000), 'dy milionë e pesëqind mijë')
eq(amountWords(118.75), 'njëqind e tetëmbëdhjetë euro e shtatëdhjetë e pesë cent')
eq(amountWords(22.13), 'njëzet e dy euro e trembëdhjetë cent')
eq(amountWords(50), 'pesëdhjetë euro')
eq(amountWords(0.5), 'zero euro e pesëdhjetë cent')
eq(amountWords(1180), 'një mijë e njëqind e tetëdhjetë euro')
eq(amountWords(-118), 'minus njëqind e tetëmbëdhjetë euro')

// IBAN: a valid Kosovo IBAN (the standard example), a wrong check digit, a short one, a valid foreign IBAN
eq(String(ibanProblem('XK05 1212 0123 4567 8906')), 'null')
eq(String(ibanProblem('XK06 1212 0123 4567 8906')), 'Shifrat e kontrollit të IBAN-it nuk përputhen – kontrollo numrin')
eq(String(ibanProblem('XK05 1212 0123')), 'IBAN-i i Kosovës ka 20 shenja: XK dhe 18 shifra')
eq(String(ibanProblem('DE89 3704 0044 0532 0130 00')), 'null')
eq(formatIban('xk051212012345678906'), 'XK05 1212 0123 4567 8906')

// The format by VAT status (Ligji 05/L-037, nenet 45/46; lirimet 27/28/31–33; ngarkesa e kundërt neni 52)
const doc = { kind: 'sale', doc_type: 'invoice', export: false, vat_flag: 'none', vat_e: 0, vat_d: 0, net_e: 0, net_d: 0, amt_c: 0, amt_a: 0 }
eq(String(isVatInvoice({ ...doc, amt_a: 50 }, false)), 'false')
eq(String(isVatInvoice({ ...doc, amt_a: 50 }, true)), 'true')
eq(String(isVatInvoice({ ...doc, amt_a: 50, seller_vat: false }, true)), 'false')
eq(String(isVatInvoice({ ...doc, net_e: 100, vat_e: 18, seller_vat: false }, false)), 'true')
eq(invoiceTitle(doc, false), 'Faturë shitjeje pa TVSH')
eq(invoiceTitle(doc, true), 'Faturë tatimore')
eq(invoiceTitle({ ...doc, kind: 'proforma' }, false), 'Proformë pa TVSH')
eq(String(legalRefText('art27|1.8')), 'neni 27, paragrafi 1, nënparagrafi 1.8')
eq(String(legalRefText('art31')), 'neni 31')
eq(String(legalRefText('tjeter')), 'null')
eq(vatNotes({ ...doc, amt_a: 40, vat_legal_ref: 'art27|1.8' }).join(' '), 'Furnizim i liruar nga TVSH-ja sipas Ligjit nr. 05/L-037 për TVSH-në, neni 27, paragrafi 1, nënparagrafi 1.8.')
eq(vatNotes({ ...doc, amt_c: 300, export: true }).join(' '), 'Furnizim i liruar nga TVSH-ja sipas Ligjit nr. 05/L-037 për TVSH-në, neni 31.')
eq(vatNotes({ ...doc, amt_c: 300, vat_flag: 'reverse_charge' }).join(' '), 'Ngarkesë e kundërt: TVSH-në e llogarit dhe e paguan blerësi (Ligji nr. 05/L-037 për TVSH-në, neni 52, paragrafi 1).')
eq(String(vatNotes({ ...doc, net_e: 100, vat_e: 18 }).length), '0')
eq(String(vatInvoiceProblems({ ...doc, amt_a: 40 }).length), '1')
eq(String(vatInvoiceProblems({ ...doc, amt_a: 40, vat_legal_ref: 'art28' }).length), '0')

// Dates typed and shown day.month.year
eq(formatDayDate('2026-12-07'), '07.12.2026')
eq(formatDayDate('2026-12'), '12.2026')
eq(String(parseDayDate('7.12.2026')), '2026-12-07')
eq(String(parseDayDate('07/12/2026')), '2026-12-07')
eq(String(parseDayDate('7-12-26')), '2026-12-07')
eq(String(parseDayDate('07122026')), '2026-12-07')
eq(String(parseDayDate('2026-12-07')), '2026-12-07')
eq(String(parseDayDate('31.02.2026')), 'null')
eq(String(parseDayDate('29.02.2028')), '2028-02-29')
eq(String(parseDayDate('12/2026')), 'null')
eq(String(parseDayDate('')), '')
eq(String(parseMonth('12.2026')), '2026-12')
eq(String(parseMonth('3/26')), '2026-03')
eq(String(parseMonth('13.2026')), 'null')

if (failed) {
  console.error(`\n${failed} prova dështuan`)
  process.exit(1)
}
console.log('\nTë gjitha provat e faturës kaluan')
