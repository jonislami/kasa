// The amount in words on the invoice ("Shuma me fjalë").
//   npx tsx --tsconfig tsconfig.app.json scripts/invoice-selftest.ts
import { amountWords, numberWords } from '../src/kontabilist/amountWords'
import { formatIban, ibanProblem } from '../src/kontabilist/banks'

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

if (failed) {
  console.error(`\n${failed} prova dështuan`)
  process.exit(1)
}
console.log('\nTë gjitha provat e faturës kaluan')
