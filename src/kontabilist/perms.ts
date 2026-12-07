// Departments, roles and permissions of the office members (0065). The database checks every action
// (_acc_perm_guard, RLS, the read RPCs); this file mirrors the catalog for the member dialog and hides what a
// member may not do. A member without permissions set (or before 0065) has full access, as before.
import { createContext, useContext } from 'react'
import type { AccMe } from './api'

export type Perm =
  | 'partners.view' | 'partners.edit'
  | 'sales.view' | 'sales.issue' | 'sales.correct' | 'sales.email'
  | 'purchases.view' | 'purchases.edit'
  | 'payments.edit' | 'bank.edit'
  | 'ledger.view' | 'ledger.edit' | 'period.close' | 'reports.view'
  | 'inventory.view' | 'inventory.edit' | 'kasa.view'
  | 'tax.view' | 'tax.prepare' | 'tax.file' | 'tax.pay'
  | 'payroll.view' | 'payroll.prepare' | 'payroll.file' | 'payroll.pay'
  | 'cash.view' | 'cash.in' | 'cash.out' | 'cash.transfer'
  | 'hr.view' | 'hr.edit' | 'hr.leave' | 'hr.attendance' | 'hr.files'
  | 'debts.view' | 'contracts.edit'
  | 'company.edit' | 'docs.view' | 'docs.edit' | 'vehicles.view' | 'vehicles.edit'

export const PERM_AREAS: { area: string; perms: { key: Perm; label: string }[] }[] = [
  {
    area: 'Financat',
    perms: [
      { key: 'partners.view', label: 'Shiko klientët dhe furnitorët' },
      { key: 'partners.edit', label: 'Regjistro dhe ndrysho klientët dhe furnitorët' },
      { key: 'sales.view', label: 'Shiko faturat e shitjes' },
      { key: 'sales.issue', label: 'Lësho fatura shitjeje dhe proforma' },
      { key: 'sales.correct', label: 'Korrigjo, anulo ose fshi faturat e shitjes' },
      { key: 'purchases.view', label: 'Shiko blerjet dhe shpenzimet' },
      { key: 'purchases.edit', label: 'Regjistro blerjet dhe shpenzimet' },
      { key: 'payments.edit', label: 'Regjistro pagesat e faturave' },
      { key: 'bank.edit', label: 'Banka: llogaritë, ekstraktet dhe rakordimi' },
      { key: 'ledger.view', label: 'Shiko librin kontabël' },
      { key: 'ledger.edit', label: 'Regjistrime në ditar, plani kontabël, mjetet, kreditë' },
      { key: 'period.close', label: 'Mbyll ose hap muajin' },
      { key: 'reports.view', label: 'Raportet financiare periodike dhe vjetore' },
      { key: 'inventory.view', label: 'Shiko artikujt dhe stokun' },
      { key: 'inventory.edit', label: 'Hyrje dhe dalje stoku, inventarizimi' },
      { key: 'kasa.view', label: 'Shitjet dhe stoku i arkës KontoSef' },
    ],
  },
  {
    area: 'Tatimet',
    perms: [
      { key: 'tax.view', label: 'Shiko tatimet dhe librat e ATK-së' },
      { key: 'tax.prepare', label: 'Përgatit deklaratat tatimore' },
      { key: 'tax.file', label: 'Dorëzo deklaratat në ATK' },
      { key: 'tax.pay', label: 'Regjistro pagesën e tatimit' },
    ],
  },
  {
    area: 'Pagat',
    perms: [
      { key: 'payroll.view', label: 'Shiko pagat' },
      { key: 'payroll.prepare', label: 'Përgatit listën e pagave' },
      { key: 'payroll.file', label: 'Konfirmo dhe dorëzo pagat në ATK' },
      { key: 'payroll.pay', label: 'Regjistro pagesën e pagave dhe kontributeve' },
    ],
  },
  {
    area: 'Arka',
    perms: [
      { key: 'cash.view', label: 'Shiko arkën dhe lëvizjet' },
      { key: 'cash.in', label: 'Regjistro hyrjet në arkë (dorëzimet e inkasantëve)' },
      { key: 'cash.out', label: 'Regjistro daljet dhe tërheqjet nga arka' },
      { key: 'cash.transfer', label: 'Transfero para nga arka në bankë' },
    ],
  },
  {
    area: 'Personeli',
    perms: [
      { key: 'hr.view', label: 'Shiko punonjësit' },
      { key: 'hr.edit', label: 'Shto dhe ndrysho punonjësit dhe kontratat e punës' },
      { key: 'hr.leave', label: 'Kërkesat dhe vendimet për pushim' },
      { key: 'hr.attendance', label: 'Vijueshmëria dhe mungesat' },
      { key: 'hr.files', label: 'Dosja e punonjësit (dokumentet, fotografia)' },
    ],
  },
  {
    area: 'Shitja',
    perms: [
      { key: 'sales.email', label: 'Dërgo faturat me email te klientët' },
      { key: 'debts.view', label: 'Përcjell pagesat, borxhin dhe faturat e vonuara' },
      { key: 'contracts.edit', label: 'Kontratat me klientët' },
    ],
  },
  {
    area: 'Kompania',
    perms: [
      { key: 'company.edit', label: 'Të dhënat dhe cilësimet e kompanisë' },
      { key: 'docs.view', label: 'Shiko dokumentet e kompanisë dhe arkivën' },
      { key: 'docs.edit', label: 'Ngarko dhe ndrysho dokumentet e kompanisë' },
      { key: 'vehicles.view', label: 'Shiko automjetet' },
      { key: 'vehicles.edit', label: 'Regjistro automjetet dhe servisimet' },
    ],
  },
]

export const ALL_PERMS: Perm[] = PERM_AREAS.flatMap((a) => a.perms.map((p) => p.key))
export const PERM_LABEL = Object.fromEntries(PERM_AREAS.flatMap((a) => a.perms.map((p) => [p.key, p.label]))) as Record<Perm, string>

export type Department = 'finance' | 'cashier' | 'hr' | 'sales'

export const DEPARTMENTS: { key: Department; label: string; help: string; perms: Perm[] }[] = [
  {
    key: 'finance',
    label: 'Zyra e financave',
    help: 'Subjektet, blerjet dhe shitjet, faturat, pagat, deklaratat dhe pagesa e tatimeve, raportet',
    perms: [
      'partners.view', 'partners.edit', 'sales.view', 'sales.issue', 'sales.correct', 'sales.email',
      'purchases.view', 'purchases.edit', 'payments.edit', 'bank.edit', 'cash.view',
      'ledger.view', 'ledger.edit', 'period.close', 'reports.view', 'inventory.view', 'inventory.edit', 'kasa.view',
      'tax.view', 'tax.prepare', 'tax.file', 'tax.pay',
      'payroll.view', 'payroll.prepare', 'payroll.file', 'payroll.pay', 'debts.view', 'docs.view',
    ],
  },
  {
    key: 'cashier',
    label: 'Arkëtarët',
    help: 'Hyrjet nga inkasantët, daljet dhe tërheqjet, transferi nga arka në bankë',
    perms: ['cash.view', 'cash.in', 'cash.out', 'cash.transfer'],
  },
  {
    key: 'hr',
    label: 'Zyra e personelit (Burimet njerëzore)',
    help: 'Kontratat e punës, pushimet, vijueshmëria, dosja e punonjësit',
    perms: ['hr.view', 'hr.edit', 'hr.leave', 'hr.attendance', 'hr.files'],
  },
  {
    key: 'sales',
    label: 'Departamenti i shitjes',
    help: 'Kontratat me klientët, dërgimi i faturave me email, pagesat dhe borxhet e klientëve',
    perms: ['partners.view', 'sales.view', 'sales.email', 'debts.view', 'contracts.edit'],
  },
]
export const DEPARTMENT_LABEL = Object.fromEntries(DEPARTMENTS.map((d) => [d.key, d.label])) as Record<Department, string>

/** An action brings its "view" permission (sales.issue → sales.view), as the database does when saving. */
export function withViews(perms: Iterable<string>): Perm[] {
  const out = new Set<string>()
  for (const p of perms) {
    out.add(p)
    const view = p.split('.')[0] + '.view'
    if ((ALL_PERMS as string[]).includes(view)) out.add(view)
  }
  return ALL_PERMS.filter((p) => out.has(p))
}

/** null = everything (office admin, or a member whose permissions were never set). */
export type PermSet = ReadonlySet<string> | null

export function permSet(me: AccMe | null | undefined): PermSet {
  if (!me || me.accountant?.role === 'admin' || !Array.isArray(me.perms)) return null
  return new Set(me.perms)
}

/** Whether the member may do any of the given actions. */
export function canAny(set: PermSet, perms: readonly string[] | undefined): boolean {
  if (!set || !perms || perms.length === 0) return true
  return perms.some((p) => set.has(p))
}

/** The signed-in member's permissions, for any component below RequireAccountant. */
export const PermsContext = createContext<PermSet>(null)

/** can(...perms): whether the member may do any of them. */
export function useCan(): (...perms: Perm[]) => boolean {
  const set = useContext(PermsContext)
  return (...perms: Perm[]) => canAny(set, perms)
}
