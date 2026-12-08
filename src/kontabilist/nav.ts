// Navigation of KontoSef Kontabilist: the office pages and the menu of one company, grouped the way an
// accountant closes a month (documents → money → ledger → reports → taxes → payroll).
import {
  Car,
  FolderOpen,
  Repeat,
  Archive,
  BookOpen,
  BookText,
  Boxes,
  Briefcase,
  Building2,
  CalendarDays,
  FileBarChart,
  FileSpreadsheet,
  FileText,
  HandCoins,
  Landmark,
  LayoutGrid,
  ListTree,
  Lock,
  Package,
  Percent,
  Receipt,
  Scale,
  ScanLine,
  ShieldCheck,
  ShoppingCart,
  Store,
  TrendingUp,
  UserCog,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import { canAny, type Perm, type PermSet } from './perms'

export interface MenuItem {
  key: string
  label: string
  icon: LucideIcon
  kasaOnly?: boolean
  /** Only for a company registered for VAT (the menu drops it for the others). */
  vatOnly?: boolean
  /** Extra words the global search matches (abbreviations, ATK form codes). */
  keywords?: string
  /** 0065: any of these permissions shows the page (none = everyone). */
  perm?: Perm[]
}

export interface MenuGroup {
  group: string
  items: MenuItem[]
}

export const MENU: MenuGroup[] = [
  {
    group: 'Përmbledhje',
    items: [
      { key: 'paneli', label: 'Paneli', icon: LayoutGrid, keywords: 'dashboard ballina', perm: ['reports.view'] },
      { key: 'pasqyra', label: 'Pasqyra e periudhës', icon: FileBarChart, perm: ['reports.view'] },
    ],
  },
  {
    group: 'Dokumentet',
    items: [
      { key: 'shitjet', label: 'Faturat e shitjes', icon: Receipt, keywords: 'fatura shitje', perm: ['sales.view', 'debts.view'] },
      { key: 'blerjet', label: 'Blerjet dhe shpenzimet', icon: ShoppingCart, keywords: 'fatura blerje shpenzim', perm: ['purchases.view'] },
      { key: 'proformat', label: 'Proformat', icon: FileText, perm: ['sales.view'] },
      { key: 'faturimi', label: 'Faturimi masiv', icon: Repeat, keywords: 'faturim i rregullt mujor abonim', perm: ['sales.issue'] },
      { key: 'skanimi', label: 'Skanimi me AI', icon: ScanLine, keywords: 'ocr skano', perm: ['purchases.edit', 'sales.issue'] },
      { key: 'partneret', label: 'Klientët dhe furnitorët', icon: Users, keywords: 'partner furnitor bleres', perm: ['partners.view', 'partners.edit'] },
    ],
  },
  {
    group: 'Thesari',
    items: [
      { key: 'banka', label: 'Arka dhe banka', icon: Landmark, keywords: 'ekstrakt rakordim kesh', perm: ['cash.view', 'bank.edit'] },
      { key: 'borxhet', label: 'Borxhet dhe detyrimet', icon: HandCoins, keywords: 'borxhet detyrimet vjetersia', perm: ['debts.view', 'sales.view', 'purchases.view', 'reports.view'] },
    ],
  },
  {
    group: 'Libri kontabël',
    items: [
      { key: 'ditari', label: 'Ditari', icon: BookOpen, keywords: 'journal regjistrim', perm: ['ledger.view'] },
      { key: 'libri', label: 'Libri kryesor', icon: BookText, keywords: 'ledger kartela', perm: ['ledger.view', 'reports.view'] },
      { key: 'bilanci', label: 'Bilanci provues', icon: Scale, perm: ['ledger.view', 'reports.view'] },
      { key: 'konto', label: 'Plani kontabël', icon: ListTree, keywords: 'kontot', perm: ['ledger.view'] },
      { key: 'asetet', label: 'Mjetet themelore', icon: Boxes, keywords: 'amortizimi asetet', perm: ['ledger.view'] },
      { key: 'mbyllja', label: 'Mbyllja e muajit', icon: Lock, perm: ['period.close'] },
    ],
  },
  {
    group: 'Raportet',
    items: [
      { key: 'pasqyrat', label: 'Pasqyrat financiare', icon: FileBarChart, keywords: 'bilanci i gjendjes pf', perm: ['reports.view'] },
      { key: 'fitimi', label: 'Fitimi dhe humbja', icon: TrendingUp, perm: ['reports.view'] },
      { key: 'tvsh_permbledhje', label: 'TVSH sipas normave', icon: FileBarChart, vatOnly: true, perm: ['reports.view', 'tax.view'] },
    ],
  },
  {
    group: 'Tatimet – ATK',
    items: [
      { key: 'kontrolli', label: 'Kontrolli para dorëzimit', icon: ShieldCheck, keywords: 'validimi gabimet', perm: ['tax.view'] },
      { key: 'tvsh', label: 'Deklarata e TVSH-së', icon: Percent, keywords: 'tv formulari', vatOnly: true, perm: ['tax.view'] },
      { key: 'librat_atk', label: 'Libri i shitjes dhe blerjes', icon: BookOpen, keywords: 'lsh lb edi', perm: ['tax.view'] },
      { key: 'wr', label: 'Formulari WR', icon: FileSpreadsheet, keywords: 'tatimi ne burim qira', perm: ['tax.view'] },
      { key: 'tatimet', label: 'Tatimet e tjera dhe afatet', icon: CalendarDays, keywords: 'qs ql is il tremujor vjetor kalendari', perm: ['tax.view'] },
    ],
  },
  {
    group: 'Pagat dhe personeli',
    items: [
      { key: 'pagat', label: 'Pagat', icon: UserCog, keywords: 'wm cm wpk kontributet', perm: ['payroll.view'] },
      { key: 'punonjesit', label: 'Punonjësit dhe kontratat', icon: Users, keywords: 'hr', perm: ['hr.view', 'payroll.view', 'hr.files'] },
      { key: 'vijueshmeria', label: 'Orari dhe vijueshmëria', icon: CalendarDays, perm: ['hr.attendance', 'hr.view'] },
      { key: 'pushimet', label: 'Pushimet dhe vendimet', icon: FileText, perm: ['hr.leave', 'hr.view'] },
    ],
  },
  { group: 'Inventari', items: [{ key: 'inventari', label: 'Artikujt dhe depot', icon: Warehouse, keywords: 'stoku', perm: ['inventory.view'] }] },
  {
    group: 'Arka KontoSef',
    items: [
      { key: 'arka', label: 'Shitjet e arkës', icon: Store, kasaOnly: true, perm: ['kasa.view'] },
      { key: 'stoku', label: 'Stoku i arkës', icon: Package, kasaOnly: true, perm: ['kasa.view'] },
    ],
  },
  {
    group: 'Kompania',
    items: [
      { key: 'klienti', label: 'Të dhënat e kompanisë', icon: Building2, perm: ['company.edit'] },
      { key: 'dokumentet', label: 'Dokumentet e kompanisë', icon: FolderOpen, keywords: 'libreza vetura targa kontrata certifikata polica sigurimi leje', perm: ['docs.view', 'contracts.edit'] },
      { key: 'automjetet', label: 'Automjetet', icon: Car, keywords: 'vetura kamion targa kilometrazh servis regjistrim sigurim kontroll teknik', perm: ['vehicles.view'] },
      { key: 'zyra', label: 'Kontrata, detyrat, kërkesat', icon: Briefcase },
      { key: 'arkiva', label: 'Arkiva e dokumenteve', icon: Archive, perm: ['docs.view'] },
    ],
  },
]

/** Pages of the office (outside a company). */
export const OFFICE_NAV: { to: string; label: string; icon: LucideIcon; end?: boolean; perm?: Perm[] }[] = [
  { to: '/', label: 'Kompanitë', icon: Building2, end: true },
  { to: '/puna', label: 'Puna dhe afatet', icon: Briefcase },
  { to: '/arkiva', label: 'Arkiva', icon: Archive, perm: ['docs.view'] },
  { to: '/zyra', label: 'Zyra dhe ekipi', icon: Users },
]

/** Whether a menu page is shown for the company: Arka pages need the KontoSef link, the VAT return needs VAT registration,
 *  and the member needs one of the page's permissions (0065). */
export const menuShows = (i: MenuItem, c: { linked: boolean; vat: boolean; perms?: PermSet }) =>
  (!i.kasaOnly || c.linked) && (!i.vatOnly || c.vat) && canAny(c.perms ?? null, i.perm)

export function menuItem(key: string): { item: MenuItem; group: string } | null {
  for (const g of MENU) {
    const item = g.items.find((i) => i.key === key)
    if (item) return { item, group: g.group }
  }
  return null
}
