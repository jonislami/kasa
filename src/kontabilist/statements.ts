// The four main financial statements, as the Kosovo reporting models name them, built from the accounting entries:
//   1. Pasqyra e pozitës financiare (balance at the end of the period)
//   2. Pasqyra e të ardhurave gjithëpërfshirëse (profit or loss of the period and other comprehensive income)
//   3. Pasqyra e rrjedhës së parasë (direct method: every entry that touches cash or a bank account)
//   4. Pasqyra e ndryshimeve në ekuitet (equity from the start to the end of the period)
// Input: the trial balance of the period (opening before `from`, movements in it, closing; debit positive) and the
// journal of the period. Pure (no database / browser imports): scripts/statements-selftest.ts checks it in Node.
//
// Accounts by the program's chart: 10xx cash and banks, 12xx customers, 13xx stock, 14xx prepayments, 16xx VAT
// deductible, 2xxx fixed assets, 31xx suppliers, 32xx loans, 34–35xx wages and contributions, 36xx/3790 VAT,
// 37xx taxes, 40xx owner's capital, 41xx retained earnings, 49xx opening balances, 5xxx income, 6xxx expenses.

export interface TbInput {
  code: string
  name: string
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
  opening: number
  debit: number
  credit: number
  closing: number
}
export interface JournalInput {
  source: string
  lines: { account: string; debit: number; credit: number }[]
}

export interface Line {
  label: string
  code?: string
  amount: number
  /** Indented detail line (one account) under a heading. */
  detail?: boolean
}
export interface Block {
  title?: string
  lines: Line[]
  total?: Line
}
export interface Statement {
  title: string
  blocks: Block[]
  /** Final lines, highlighted. */
  result: Line[]
  /** A check that must hold (e.g. assets = equity + liabilities); null = fine. */
  warning: string | null
}

export interface EquityTable {
  title: string
  columns: string[]
  rows: { label: string; values: number[]; total?: boolean }[]
  warning: string | null
}

export interface FinancialStatements {
  position: Statement
  income: Statement
  cashflow: Statement
  equity: EquityTable
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const sum = (l: { amount: number }[]) => r2(l.reduce((a, x) => a + x.amount, 0))
const starts = (code: string, ...p: string[]) => p.some((x) => code.startsWith(x))
const nz = (v: number) => Math.abs(v) >= 0.005

function detail(rows: TbInput[], amount: (r: TbInput) => number): Line[] {
  return rows.map((r) => ({ label: r.name, code: r.code, amount: r2(amount(r)), detail: true })).filter((l) => nz(l.amount))
}

export function buildStatements(tb: TbInput[], journal: JournalInput[], asOf: string): FinancialStatements {
  const typeOf = (r: TbInput) => r.type
  const asset = tb.filter((r) => typeOf(r) === 'asset')
  const liab = tb.filter((r) => typeOf(r) === 'liability')
  const eq = tb.filter((r) => typeOf(r) === 'equity')
  const pl = tb.filter((r) => typeOf(r) === 'income' || typeOf(r) === 'expense')
  const period = (r: TbInput) => r.credit - r.debit // income positive, expense negative
  const result = r2(pl.reduce((a, r) => a + period(r), 0))
  const priorResults = r2(-pl.reduce((a, r) => a + r.opening, 0))

  // ---------------------------------------------------------------- 1. position
  const nonCurrent = asset.filter((r) => r.code.startsWith('2'))
  const current = asset.filter((r) => !r.code.startsWith('2'))
  const curGroups: [string, (c: string) => boolean][] = [
    ['Stoqet', (c) => starts(c, '13')],
    ['Llogaritë e arkëtueshme', (c) => starts(c, '12')],
    ['Parapagimet dhe pasuri të tjera', (c) => !starts(c, '10', '12', '13')],
    ['Paraja dhe ekuivalentët e saj', (c) => starts(c, '10')],
  ]
  const curLines: Line[] = []
  for (const [label, f] of curGroups) {
    const l = detail(current.filter((r) => f(r.code)), (r) => r.closing)
    if (l.length) curLines.push({ label, amount: sum(l) }, ...l)
  }
  const ncLines = detail(nonCurrent, (r) => r.closing)
  const assetsTotal = r2(sum(ncLines) + sum(curLines.filter((l) => l.detail)))

  const capital = r2(-eq.filter((r) => starts(r.code, '40')).reduce((a, r) => a + r.closing, 0))
  const retained = r2(-eq.filter((r) => starts(r.code, '41')).reduce((a, r) => a + r.closing, 0) + priorResults)
  const otherEq = r2(-eq.filter((r) => !starts(r.code, '40', '41')).reduce((a, r) => a + r.closing, 0))
  const eqLines: Line[] = [
    { label: 'Kapitali i pronarit / aksionar', amount: capital },
    { label: 'Fitimi i mbajtur (humbja e bartur)', amount: retained },
    ...(nz(otherEq) ? [{ label: 'Rezerva dhe ekuitet tjetër', amount: otherEq }] : []),
    { label: 'Fitimi (humbja) e periudhës', amount: result },
  ]
  const equityTotal = sum(eqLines)
  const ltLiab = detail(liab.filter((r) => starts(r.code, '32')), (r) => -r.closing)
  const stLiab = detail(liab.filter((r) => !starts(r.code, '32')), (r) => -r.closing)
  const liabTotal = r2(sum(ltLiab) + sum(stLiab))
  const posDiff = r2(assetsTotal - equityTotal - liabTotal)
  const position: Statement = {
    title: 'Pasqyra e pozitës financiare',
    blocks: [
      { title: 'Pasuritë afatgjata', lines: ncLines, total: { label: 'Gjithsej pasuritë afatgjata', amount: sum(ncLines) } },
      { title: 'Pasuritë afatshkurtra', lines: curLines, total: { label: 'Gjithsej pasuritë afatshkurtra', amount: sum(curLines.filter((l) => l.detail)) } },
      { lines: [], total: { label: 'GJITHSEJ PASURITË', amount: assetsTotal } },
      { title: 'Ekuiteti', lines: eqLines, total: { label: 'Gjithsej ekuiteti', amount: equityTotal } },
      { title: 'Detyrimet afatgjata', lines: ltLiab, total: { label: 'Gjithsej detyrimet afatgjata', amount: sum(ltLiab) } },
      { title: 'Detyrimet afatshkurtra', lines: stLiab, total: { label: 'Gjithsej detyrimet afatshkurtra', amount: sum(stLiab) } },
    ],
    result: [{ label: 'GJITHSEJ EKUITETI DHE DETYRIMET', amount: r2(equityTotal + liabTotal) }],
    warning: nz(posDiff) ? `Pasuritë nuk barazohen me ekuitetin dhe detyrimet: diferenca ${posDiff.toFixed(2).replace('.', ',')} €. Kontrollo bilancin provues.` : null,
  }

  // ---------------------------------------------------------------- 2. comprehensive income
  const inc = pl.filter((r) => r.type === 'income')
  const exp = pl.filter((r) => r.type === 'expense')
  const revenue = detail(inc.filter((r) => starts(r.code, '50', '51')), period)
  const otherIncome = detail(inc.filter((r) => !starts(r.code, '50', '51', '5910')), period)
  const finIncome = detail(inc.filter((r) => starts(r.code, '5910')), period)
  const cost = (f: (c: string) => boolean) => detail(exp.filter((r) => f(r.code)), (r) => -period(r))
  const cogs = cost((c) => starts(c, '60'))
  const staff = cost((c) => starts(c, '62'))
  const depr = cost((c) => starts(c, '66'))
  const finCost = cost((c) => starts(c, '65', '67'))
  const opex = cost((c) => !starts(c, '60', '62', '66', '65', '67'))
  const operating = r2(sum(revenue) + sum(otherIncome) - sum(cogs) - sum(staff) - sum(depr) - sum(opex))
  const finNet = r2(sum(finIncome) - sum(finCost))
  const negate = (l: Line[]) => l.map((x) => ({ ...x, amount: -x.amount }))
  const income: Statement = {
    title: 'Pasqyra e të ardhurave gjithëpërfshirëse',
    blocks: [
      { title: 'Të hyrat', lines: [...revenue, ...otherIncome], total: { label: 'Gjithsej të hyrat', amount: r2(sum(revenue) + sum(otherIncome)) } },
      {
        title: 'Shpenzimet operative',
        lines: [
          ...(cogs.length ? [{ label: 'Kostoja e mallrave të shitura', amount: -sum(cogs) }] : []),
          ...(staff.length ? [{ label: 'Shpenzimet e personelit', amount: -sum(staff) }, ...negate(staff)] : []),
          ...(depr.length ? [{ label: 'Amortizimi', amount: -sum(depr) }] : []),
          ...(opex.length ? [{ label: 'Shpenzime të tjera operative', amount: -sum(opex) }, ...negate(opex)] : []),
        ],
        total: { label: 'Gjithsej shpenzimet operative', amount: -r2(sum(cogs) + sum(staff) + sum(depr) + sum(opex)) },
      },
      { lines: [], total: { label: 'Fitimi (humbja) operativ', amount: operating } },
      { title: 'Të ardhurat dhe shpenzimet financiare', lines: [...finIncome, ...negate(finCost)], total: { label: 'Neto', amount: finNet } },
    ],
    result: [
      { label: 'Fitimi (humbja) e periudhës', amount: result },
      { label: 'Të ardhurat e tjera gjithëpërfshirëse', amount: 0 },
      { label: 'TOTALI I TË ARDHURAVE GJITHËPËRFSHIRËSE', amount: result },
    ],
    warning: nz(r2(operating + finNet - result)) ? 'Shuma e zërave nuk përputhet me rezultatin e periudhës.' : null,
  }

  // ---------------------------------------------------------------- 3. cash flow (direct method)
  type Cat = 'receipts' | 'suppliers' | 'staff' | 'taxes' | 'interest' | 'investing' | 'loans' | 'equity'
  const cat = (code: string): Cat | 'vat' | 'cash' => {
    if (starts(code, '10')) return 'cash'
    if (starts(code, '16', '36', '3790')) return 'vat'
    if (starts(code, '5910', '65', '67')) return 'interest'
    if (starts(code, '12', '5')) return 'receipts'
    if (starts(code, '62', '34', '35')) return 'staff'
    if (starts(code, '37', '64')) return 'taxes'
    if (starts(code, '2')) return 'investing'
    if (starts(code, '32')) return 'loans'
    if (starts(code, '4')) return 'equity'
    return 'suppliers'
  }
  const flows: Record<Cat, number> = { receipts: 0, suppliers: 0, staff: 0, taxes: 0, interest: 0, investing: 0, loans: 0, equity: 0 }
  let openingFromEntries = 0
  for (const g of journal) {
    const cashDelta = g.lines.filter((l) => cat(l.account) === 'cash').reduce((a, l) => a + l.debit - l.credit, 0)
    if (!nz(cashDelta)) continue
    if (g.source === 'opening') {
      openingFromEntries += cashDelta
      continue
    }
    // each other line brings its own part of the cash (credit − debit); VAT follows the main line of the entry
    const parts = g.lines.filter((l) => cat(l.account) !== 'cash').map((l) => ({ c: cat(l.account), v: l.credit - l.debit }))
    const main = parts.filter((p) => p.c !== 'vat').sort((a, b) => Math.abs(b.v) - Math.abs(a.v))[0]?.c ?? 'taxes'
    for (const p of parts) flows[(p.c === 'vat' ? main : p.c) as Cat] += p.v
  }
  for (const k of Object.keys(flows) as Cat[]) flows[k] = r2(flows[k])
  const cashRows = asset.filter((r) => starts(r.code, '10'))
  const cashOpen = r2(cashRows.reduce((a, r) => a + r.opening, 0) + openingFromEntries)
  const cashClose = r2(cashRows.reduce((a, r) => a + r.closing, 0))
  const opLines: Line[] = (
    [
      ['Arkëtimet nga klientët', flows.receipts],
      ['Pagesat te furnitorët dhe për shpenzime', flows.suppliers],
      ['Pagesat për punonjësit (paga dhe kontribute)', flows.staff],
      ['Tatimet dhe taksat e paguara (neto)', flows.taxes],
      ['Interesi dhe provizionet bankare (neto)', flows.interest],
    ] as [string, number][]
  )
    .filter(([, v], i) => i === 0 || nz(v))
    .map(([label, amount]) => ({ label, amount }))
  const op = sum(opLines)
  const invLines: Line[] = [{ label: 'Blerja (–) / shitja (+) e pasurive afatgjata', amount: flows.investing }]
  const finLines: Line[] = [
    { label: 'Kreditë dhe huatë e marra (+) / të kthyera (–)', amount: flows.loans },
    { label: 'Kapitali i futur (+) / tërheqjet e pronarit dhe dividendat (–)', amount: flows.equity },
  ]
  const net = r2(op + flows.investing + flows.loans + flows.equity)
  const cfDiff = r2(cashOpen + net - cashClose)
  const cashflow: Statement = {
    title: 'Pasqyra e rrjedhës së parasë',
    blocks: [
      { title: 'Rrjedha e parasë nga aktivitetet operative', lines: opLines, total: { label: 'Paraja neto nga aktivitetet operative', amount: op } },
      { title: 'Rrjedha e parasë nga aktivitetet investuese', lines: invLines, total: { label: 'Paraja neto nga aktivitetet investuese', amount: flows.investing } },
      { title: 'Rrjedha e parasë nga aktivitetet financuese', lines: finLines, total: { label: 'Paraja neto nga aktivitetet financuese', amount: r2(flows.loans + flows.equity) } },
    ],
    result: [
      { label: 'Rritja (rënia) neto e parasë', amount: net },
      { label: 'Paraja në fillim të periudhës', amount: cashOpen },
      { label: 'PARAJA NË FUND TË PERIUDHËS', amount: r2(cashOpen + net) },
    ],
    warning: nz(cfDiff) ? `Paraja në fund (${(cashOpen + net).toFixed(2).replace('.', ',')} €) nuk përputhet me arkën dhe bankën në libër (${cashClose.toFixed(2).replace('.', ',')} €).` : null,
  }

  // ---------------------------------------------------------------- 4. changes in equity
  const open40 = r2(-eq.filter((r) => starts(r.code, '40')).reduce((a, r) => a + r.opening, 0))
  const open41 = r2(-eq.filter((r) => starts(r.code, '41')).reduce((a, r) => a + r.opening, 0) + priorResults)
  const openOther = r2(-eq.filter((r) => !starts(r.code, '40', '41')).reduce((a, r) => a + r.opening, 0))
  const mov40 = r2(eq.filter((r) => starts(r.code, '40')).reduce((a, r) => a + period(r), 0))
  const mov41 = r2(eq.filter((r) => starts(r.code, '41')).reduce((a, r) => a + period(r), 0))
  const movOther = r2(eq.filter((r) => !starts(r.code, '40', '41')).reduce((a, r) => a + period(r), 0))
  const row = (label: string, v: [number, number, number, number], total = false) => ({ label, values: [...v, r2(v[0] + v[1] + v[2] + v[3])], total })
  const endRow = row('Gjendja në fund të periudhës', [r2(open40 + mov40), r2(open41 + mov41), r2(openOther + movOther), result], true)
  const eqDiff = r2(endRow.values[4] - equityTotal)
  const equity: EquityTable = {
    title: 'Pasqyra e ndryshimeve në ekuitet',
    columns: ['Kapitali', 'Fitimi i mbajtur', 'Rezerva dhe të tjera', 'Rezultati i periudhës', 'Gjithsej'],
    rows: [
      row('Gjendja në fillim të periudhës', [open40, open41, openOther, 0], true),
      row('Kapitali i futur (+) / i tërhequr (–)', [mov40, 0, 0, 0]),
      row('Shpërndarja e fitimit, dividendat dhe lëvizje të tjera', [0, mov41, movOther, 0]),
      row('Fitimi (humbja) e periudhës', [0, 0, 0, result]),
      row('Të ardhurat e tjera gjithëpërfshirëse', [0, 0, 0, 0]),
      endRow,
    ],
    warning: nz(eqDiff) ? 'Ekuiteti në fund nuk përputhet me pasqyrën e pozitës financiare.' : null,
  }
  void asOf
  return { position, income, cashflow, equity }
}
