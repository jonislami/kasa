// The four financial statements from a small set of entries: every statement must close (assets = equity + liabilities,
// cash at the end = cash and banks in the books, equity at the end = equity in the position).
//   npx tsx --tsconfig tsconfig.app.json scripts/statements-selftest.ts
import { buildStatements, type JournalInput, type TbInput } from '../src/kontabilist/statements'

let failed = 0
const ok = (name: string, cond: boolean, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : ' ' + extra}`)
  if (!cond) failed++
}

const NAMES: Record<string, [string, TbInput['type']]> = {
  '1010': ['Arka', 'asset'], '1020': ['Banka', 'asset'], '1200': ['Klientët', 'asset'], '1300': ['Stoqet', 'asset'], '1600': ['TVSH e zbritshme', 'asset'],
  '2200': ['Pajisjet', 'asset'], '2290': ['Amortizimi i akumuluar', 'asset'], '3100': ['Furnitorët', 'liability'], '3200': ['Kreditë', 'liability'],
  '3400': ['Pagat për pagesë', 'liability'], '3600': ['TVSH e llogaritur', 'liability'], '4000': ['Kapitali', 'equity'], '4100': ['Fitimi i mbajtur', 'equity'],
  '5000': ['Shitja e mallrave', 'income'], '6000': ['Kostoja e mallrave', 'expense'], '6100': ['Qiraja', 'expense'], '6200': ['Pagat', 'expense'],
  '6600': ['Amortizimi', 'expense'], '6700': ['Interesi', 'expense'],
}
type L = [string, number, number]
const g = (source: string, ...lines: L[]): JournalInput => ({ source, lines: lines.map(([account, debit, credit]) => ({ account, debit, credit })) })

// before the period: capital 5 000 into the bank, a profit of 1 000 last year (income 3 000, expenses 2 000, all through the bank)
const before: JournalInput[] = [g('opening', ['1020', 5000, 0], ['4000', 0, 5000]), g('tx', ['1020', 3000, 0], ['5000', 0, 3000]), g('tx', ['6100', 2000, 0], ['1020', 0, 2000])]
// the period
const during: JournalInput[] = [
  g('doc', ['1200', 1180, 0], ['5000', 0, 1000], ['3600', 0, 180]), // sale on credit
  g('payment', ['1020', 1180, 0], ['1200', 0, 1180]), // the customer pays
  g('doc', ['1300', 500, 0], ['1600', 90, 0], ['3100', 0, 590]), // stock bought on credit
  g('payment', ['3100', 590, 0], ['1020', 0, 590]), // supplier paid
  g('journal', ['6000', 300, 0], ['1300', 0, 300]), // cost of goods sold
  g('tx', ['6100', 200, 0], ['1600', 36, 0], ['1010', 0, 236]), // rent in cash with VAT
  g('journal', ['6200', 400, 0], ['3400', 0, 400]), // wages booked
  g('payment', ['3400', 400, 0], ['1020', 0, 400]), // wages paid
  g('tx', ['2200', 1200, 0], ['1020', 0, 1200]), // a machine
  g('journal', ['6600', 100, 0], ['2290', 0, 100]), // depreciation
  g('tx', ['1020', 2000, 0], ['3200', 0, 2000]), // a loan
  g('tx', ['6700', 20, 0], ['1020', 0, 20]), // interest
  g('tx', ['1010', 500, 0], ['1020', 0, 500]), // cash withdrawn from the bank (transfer)
  g('tx', ['4000', 300, 0], ['1020', 0, 300]), // owner takes money out
]

function tb(): TbInput[] {
  const acc = new Map<string, { opening: number; debit: number; credit: number }>()
  const add = (list: JournalInput[], into: 'opening' | 'period') => {
    for (const e of list)
      for (const l of e.lines) {
        const a = acc.get(l.account) ?? { opening: 0, debit: 0, credit: 0 }
        if (into === 'opening') a.opening += l.debit - l.credit
        else {
          a.debit += l.debit
          a.credit += l.credit
        }
        acc.set(l.account, a)
      }
  }
  add(before, 'opening')
  add(during, 'period')
  return [...acc].map(([code, a]) => ({ code, name: NAMES[code][0], type: NAMES[code][1], ...a, closing: a.opening + a.debit - a.credit }))
}

const s = buildStatements(tb(), during, '2026-12-31')
const find = (lines: { label: string; amount: number }[], label: string) => lines.find((l) => l.label === label)?.amount

ok('pozita: pa diferencë', s.position.warning === null, s.position.warning ?? '')
ok('pozita: pasuritë = ekuiteti + detyrimet', s.position.blocks[2].total!.amount === s.position.result[0].amount, `${s.position.blocks[2].total!.amount} / ${s.position.result[0].amount}`)
// result: 1 000 sales − 300 cost − 200 rent − 400 wages − 100 depreciation − 20 interest = −20
ok('të ardhurat: humbja e periudhës −20', find(s.income.result, 'Fitimi (humbja) e periudhës') === -20, JSON.stringify(s.income.result))
ok('të ardhurat: fitimi operativ 0', s.income.blocks[2].total!.amount === 0, String(s.income.blocks[2].total!.amount))
ok('të ardhurat: pa diferencë', s.income.warning === null)
ok('paraja: përputhet me arkën dhe bankën', s.cashflow.warning === null, s.cashflow.warning ?? '')
ok('paraja: arkëtimet nga klientët 1 180', find(s.cashflow.blocks[0].lines, 'Arkëtimet nga klientët') === 1180)
ok('paraja: furnitorët dhe shpenzimet −826 (590 + 236 me TVSH)', find(s.cashflow.blocks[0].lines, 'Pagesat te furnitorët dhe për shpenzime') === -826, JSON.stringify(s.cashflow.blocks[0].lines))
ok('paraja: pagat −400', find(s.cashflow.blocks[0].lines, 'Pagesat për punonjësit (paga dhe kontribute)') === -400)
ok('paraja: investimet −1 200', s.cashflow.blocks[1].total!.amount === -1200)
ok('paraja: financimi +1 700 (kredia 2 000, tërheqja −300)', s.cashflow.blocks[2].total!.amount === 1700)
ok('paraja: fillimi 6 000, fundi 6 434', find(s.cashflow.result, 'Paraja në fillim të periudhës') === 6000 && find(s.cashflow.result, 'PARAJA NË FUND TË PERIUDHËS') === 6434, JSON.stringify(s.cashflow.result))
ok('ekuiteti: pa diferencë', s.equity.warning === null)
const start = s.equity.rows[0].values
const end = s.equity.rows[s.equity.rows.length - 1].values
ok('ekuiteti: fillimi 5 000 kapital + 1 000 fitim i mbajtur', start[0] === 5000 && start[1] === 1000 && start[4] === 6000, JSON.stringify(start))
ok('ekuiteti: fundi 4 700 kapital, 1 000, −20, gjithsej 5 680', end[0] === 4700 && end[1] === 1000 && end[3] === -20 && end[4] === 5680, JSON.stringify(end))

if (failed) {
  console.error(`\n${failed} prova dështuan`)
  process.exit(1)
}
console.log('\nTë gjitha provat e pasqyrave financiare kaluan')
