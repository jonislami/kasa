import { useContext, useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Download, Link2, Pencil, Unlink } from 'lucide-react'
import { useAuth } from '@/app/AuthProvider'
import { Button, Card, Dialog, EmptyState, Input } from '@/components/ui'
import { formatKosovoDateTime, kosovoDateISO } from '@/lib/clock'
import { formatEUR } from '@/lib/money'
import { VAT_LABELS } from '@/lib/vat'
import { AccountingNotMigrated, fetchPurchases, fetchStockList, formatDay, PAYMENT_LABELS, periodLabel, periodOf, periodRange, setActiveBusiness, shiftPeriod, type Period } from '@/features/accounting/api'
import { BooksScopeProvider, CashTab, OverviewTab, PeriodPicker, ProfitTab, VatTab, type BooksScope } from '@/features/accounting/AccountingPage'
import { PurchasesTab, SalesTab, StockTab } from '@/features/accounting/BooksTabs'
import { profitSheet, purchasesSheet, salesDailySheet, stockSheet, vatSheet, type Cell, type Sheet } from '@/features/accounting/export'
import { downloadCellSheets } from './reportApi'
import { cancelLink, categoryLabel, deleteClient, docNet, fetchClientBooks, fetchDocs, PAY_STATUS_LABELS, requestLink, saveClient, setClientPeriod, type AccMe, type Client, type Doc, type DocKind } from './api'
import { BankTab } from './BankTab'
import { DashboardTab, YearByMonth } from './DashboardTab'
import { AssetsTab, CloseTab, CoaTab, JournalTab, LedgerTab, TrialBalanceTab } from './BooksTabs'
import { StatementsTab } from './FinancialStatements'
import { DebtsTab } from './DebtsTab'
import { TaxesTab } from './TaxesTab'
import { PayrollTab } from './PayrollTab'
import { ScanTab } from './ScanTab'
import { ClientOfficeTab } from './ClientOfficeTab'
import { ArchivePanel } from './ArchivePanel'
import { InventoryTab } from './InventoryTab'
import { downloadJson, fetchClientBackup, slug } from './archive'
import { VatFormTab } from './VatFormTab'
import { PartnersTab } from './PartnersTab'
import { CompanyShell } from './CompanyShell'
import { ClientDialog } from './ClientDialog'
import { DocumentsTab } from './DocumentsTab'
import { AtkBooksTab } from './AtkBooksTab'
import { WrTab } from './AtkFormsView'
import { ComplianceTab } from './ComplianceTab'
import { BrandCard } from './BrandCard'
import { BillingTab } from './BillingTab'
import { CompanyDocsTab } from './CompanyDocsTab'
import { VehiclesTab } from './VehiclesTab'
import { HrTab } from './HrTab'
import { MENU, menuItem, menuShows } from './nav'
import { PermsContext, canAny } from './perms'
import { useHotkey } from './shortcuts'

type TabKey = 'kontrolli' | 'dokumentet' | 'automjetet' | 'faturimi' | 'librat_atk' | 'wr' | 'punonjesit' | 'vijueshmeria' | 'pushimet' | 'inventari' | 'arkiva' | 'zyra' | 'skanimi' | 'pagat' | 'konto' | 'ditari' | 'libri' | 'bilanci' | 'pasqyrat' | 'asetet' | 'mbyllja' | 'paneli' | 'pasqyra' | 'banka' | 'tatimet' | 'tvsh_permbledhje' | 'shitjet' | 'proformat' | 'blerjet' | 'partneret' | 'borxhet' | 'tvsh' | 'fitimi' | 'arka' | 'stoku' | 'klienti'
const TABS: { key: TabKey; label: string; kasaOnly?: boolean }[] = [
  { key: 'paneli', label: 'Paneli' },
  { key: 'pasqyra', label: 'Pasqyra' },
  { key: 'shitjet', label: 'Shitjet' },
  { key: 'proformat', label: 'Proformat' },
  { key: 'blerjet', label: 'Blerjet & shpenzimet' },
  { key: 'partneret', label: 'Partnerët' },
  { key: 'borxhet', label: 'Borxhet' },
  { key: 'banka', label: 'Arka & banka' },
  { key: 'tatimet', label: 'Tatimet e tjera dhe afatet' },
  { key: 'punonjesit', label: 'Punonjësit dhe kontratat' },
  { key: 'vijueshmeria', label: 'Orari dhe vijueshmëria' },
  { key: 'pushimet', label: 'Pushimet' },
  { key: 'pagat', label: 'Pagat' },
  { key: 'skanimi', label: 'Skanimi me AI' },
  { key: 'zyra', label: 'Zyra' },
  { key: 'arkiva', label: 'Arkiva' },
  { key: 'dokumentet', label: 'Dokumentet e kompanisë' },
  { key: 'automjetet', label: 'Automjetet' },
  { key: 'inventari', label: 'Inventari' },
  { key: 'konto', label: 'Plani kontabël' },
  { key: 'ditari', label: 'Ditari' },
  { key: 'libri', label: 'Libri kryesor' },
  { key: 'bilanci', label: 'Bilanci provues' },
  { key: 'pasqyrat', label: 'Pasqyrat financiare' },
  { key: 'asetet', label: 'Mjetet themelore' },
  { key: 'mbyllja', label: 'Mbyllja e muajit' },
  { key: 'tvsh_permbledhje', label: 'TVSH sipas normave' },
  { key: 'tvsh', label: 'TVSH' },
  { key: 'kontrolli', label: 'Kontrolli para dorëzimit' },
  { key: 'faturimi', label: 'Faturimi masiv' },
  { key: 'librat_atk', label: 'Libri i shitjes dhe i blerjes (ATK)' },
  { key: 'wr', label: 'Formulari WR – tatimi në burim' },
  { key: 'fitimi', label: 'Fitimi' },
  { key: 'arka', label: 'Arka', kasaOnly: true },
  { key: 'stoku', label: 'Stoku', kasaOnly: true },
  { key: 'klienti', label: 'Të dhënat' },
]

const PERIOD_KEY = 'kasa.kontabilist.period'
function initialPeriod(): Period {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PERIOD_KEY) ?? 'null') as Period | null
    if (saved && ['month', 'quarter', 'year'].includes(saved.kind) && /^\d{4}-\d{2}-01$/.test(saved.start)) return saved
  } catch {
    /* fall through */
  }
  return shiftPeriod(periodOf('month'), -1)
}

/** One company's books. */
export function ClientPage({ me }: { me: AccMe }) {
  const { id = '', tab: tabParam } = useParams()
  const base = `/klient/${id}`
  const navigate = useNavigate()
  const perms = useContext(PermsContext)
  const go = (t: string) => navigate(t === 'paneli' ? base : `${base}/${t}`)
  const qc = useQueryClient()
  const { ctx } = useAuth()
  const [period, setPeriod] = useState<Period>(initialPeriod)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const range = periodRange(period)

  useEffect(() => {
    try {
      sessionStorage.setItem(PERIOD_KEY, JSON.stringify(period))
    } catch {
      /* storage unavailable */
    }
  }, [period])

  const books = useQuery({
    queryKey: ['client', id, 'books', range.from, range.to],
    queryFn: () => fetchClientBooks(id, range.from, range.to),
    retry: (count, e) => !(e instanceof AccountingNotMigrated) && count < 1,
  })
  const client = books.data?.client
  const linked = Boolean(books.data?.kasa && client?.kasa_business_id)

  // A client linked with KontoSef: open that business so its documents can be read (RLS).
  const kasaId = linked ? client!.kasa_business_id! : null
  const kasaOpen = Boolean(kasaId && ctx?.business?.id === kasaId && ctx.profile?.role === 'accountant')
  useEffect(() => {
    if (!kasaId || kasaOpen) return
    let cancelled = false
    void setActiveBusiness(kasaId)
      .then(() => {
        if (!cancelled) {
          qc.removeQueries({ queryKey: ['acc'] }) // never show another business's cached documents
          void qc.refetchQueries({ queryKey: ['session-context'] })
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [kasaId, kasaOpen, qc])

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['client', id] })
    void qc.invalidateQueries({ queryKey: ['clients'] })
  }

  const scope = useMemo<BooksScope>(
    () => ({
      link: (t) => (t === 'paneli' ? base : `${base}/${t === 'arka' && !linked ? 'pasqyra' : t}`),
      setStatus: (month, status) => setClientPeriod(id, month, status),
      invalidate: refresh,
      kasa: linked,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, linked, base],
  )

  // Alt+← / Alt+→: previous / next period on the pages that have one
  useHotkey('alt+arrowleft', () => setPeriod((p) => shiftPeriod(p, -1)))
  useHotkey('alt+arrowright', () => setPeriod((p) => (periodRange(p).to >= kosovoDateISO() ? p : shiftPeriod(p, 1))))

  const tab = TABS.find((t) => t.key === (tabParam ?? 'paneli'))
  // the office's own company (0062) is not a client: it does not open
  if (client?.is_office) return <Navigate to="/" replace />
  if (!tab || (tab.kasaOnly && books.data && !linked)) return <Navigate to={base} replace />
  // the VAT pages are only for a company registered for VAT (the menu hides them for the others)
  if (client && !client.vat_registered && (tab.key === 'tvsh' || tab.key === 'tvsh_permbledhje'))
    return <Navigate to={`${base}/${tab.key === 'tvsh' ? 'tatimet' : 'pasqyra'}`} replace />
  // 0065: a page outside the member's permissions opens the first one they have
  if (!canAny(perms, menuItem(tab.key)?.item.perm)) {
    const first = MENU.flatMap((g) => g.items).find((i) => menuShows(i, { linked, vat: Boolean(client?.vat_registered), perms }))
    if (first) return <Navigate to={first.key === 'paneli' ? base : `${base}/${first.key}`} replace />
    return (
      <CompanyShell me={me} client={client ?? null} linked={linked} active={tab.key}>
        <p className="py-16 text-center text-[14px] text-muted">Nuk ke qasje në faqet e kësaj kompanie. Administratori i zyrës t'i cakton lejet te "Zyra dhe ekipi".</p>
      </CompanyShell>
    )
  }

  const s = books.data?.summary
  const isCurrent = range.to >= kosovoDateISO()

  const exportAll = async () => {
    if (!s || !client) return
    setExporting(true)
    setExportError(null)
    try {
      const [sales, purchases] = await Promise.all([fetchDocs(id, 'sale', range.from, range.to), fetchDocs(id, 'purchase', range.from, range.to)])
      const sheets: Sheet[] = [salesDailySheet(s), docsSheet(s, 'sale', sales), docsSheet(s, 'purchase', purchases), vatSheet(s), profitSheet(s)]
      if (kasaOpen && books.data?.kasa) {
        const [kasaPurchases, stock] = await Promise.all([fetchPurchases(kasaId!, range.from, range.to), fetchStockList(kasaId!)])
        sheets.splice(3, 0, { ...purchasesSheet(books.data.kasa, kasaPurchases), name: 'Hyrjet e mallit (KontoSef)' })
        sheets.push(stockSheet(books.data.kasa, stock))
      }
      await downloadCellSheets(`${client.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-${range.from}-${range.to}.xlsx`, sheets)
    } catch (e) {
      setExportError((e as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const toolbar =
    ['klienti', 'paneli', 'pagat', 'skanimi', 'zyra', 'arkiva', 'inventari', 'tvsh', 'tatimet', 'borxhet', 'konto', 'asetet', 'mbyllja', 'librat_atk', 'wr', 'punonjesit', 'vijueshmeria', 'pushimet', 'kontrolli', 'faturimi', 'dokumentet', 'automjetet'].includes(tab.key) ? undefined : (
      <>
        <PeriodPicker period={period} onChange={setPeriod} disableNext={isCurrent} />
        <Button variant="secondary" onClick={() => void exportAll()} disabled={!s} loading={exporting}>
          <Download className="h-4 w-4" /> Periudha në Excel
        </Button>
      </>
    )

  if (books.error) {
    return (
      <CompanyShell me={me} client={null} linked={false} active={tab.key}>
        <Card>
          <EmptyState
            icon={<Building2 className="h-6 w-6" />}
            title={books.error instanceof AccountingNotMigrated ? 'Programi nuk është aktivizuar ende' : 'Kompania nuk u hap'}
            text={(books.error as Error).message}
            action={<Button onClick={() => navigate('/')}>Te kompanitë</Button>}
          />
        </Card>
      </CompanyShell>
    )
  }

  return (
    <CompanyShell me={me} client={client ?? null} linked={linked} active={tab.key} toolbar={toolbar} period={periodLabel(period)}>
      {exportError && <p className="mb-3 rounded-ctl bg-warn-100 px-4 py-2.5 text-sm text-warn-700">{exportError}</p>}

      {!s || !client ? (
        <p className="py-16 text-center text-muted">Duke ngarkuar…</p>
      ) : (
        <BooksScopeProvider value={scope}>
          <div className="flex flex-col gap-4 md:gap-5">
            {tab.key === 'paneli' && <DashboardTab client={client} onGo={(t) => go(t)} />}
            {tab.key === 'pasqyra' && (
              <>
                <OverviewTab s={s} period={period} />
                <YearByMonth client={client} />
              </>
            )}
            {tab.key === 'banka' && <BankTab client={client} from={range.from} to={range.to} onChanged={refresh} />}
            {tab.key === 'shitjet' && (
              <>
                <Facts
                  items={[
                    // a company outside VAT has no base / VAT to show: only the total of its sales
                    ...(client.vat_registered
                      ? ([
                          ['Shitjet me TVSH', formatEUR(s.sales.gross), `${s.sales.docs} dokumente`],
                          ['Baza', formatEUR(s.sales.net)],
                          ['TVSH e llogaritur', formatEUR(s.sales.vat)],
                        ] as [string, string, string?][])
                      : ([['Shitjet gjithsej', formatEUR(s.sales.gross), `${s.sales.docs} dokumente`]] as [string, string, string?][])),
                    books.data?.kasa ? ['Nga arka KontoSef', formatEUR(books.data.kasa.sales.gross), `${books.data.kasa.sales.docs} kuponë`] : ['Pa arkëtuar sot (të gjitha periudhat)', formatEUR(books.data?.receivable ?? 0), undefined, (books.data?.receivable ?? 0) > 0],
                  ]}
                />
                <DocumentsTab client={client} kind="sale" from={range.from} to={range.to} onChanged={refresh} />
                {kasaOpen && books.data?.kasa && (
                  <>
                    <h2 className="mt-2 text-[14px] font-semibold">Nga arka KontoSef · {books.data.kasa.business.name}</h2>
                    <SalesTab s={books.data.kasa} />
                  </>
                )}
              </>
            )}
            {tab.key === 'blerjet' && (
              <>
                <Facts
                  items={[
                    ['Malli dhe mjetet', formatEUR(s.purchases.gross), `${s.purchases.docs} fatura`],
                    ['Shpenzimet', formatEUR(s.expenses.gross), `${s.expenses.docs} dokumente`],
                    ['TVSH e zbritshme', formatEUR(s.purchases.vat + s.expenses.vat)],
                    ['Pa paguar sot (të gjitha periudhat)', formatEUR(books.data?.payable ?? 0), undefined, (books.data?.payable ?? 0) > 0],
                  ]}
                />
                <DocumentsTab client={client} kind="purchase" from={range.from} to={range.to} onChanged={refresh} />
                {kasaOpen && books.data?.kasa && (
                  <>
                    <h2 className="mt-2 text-[14px] font-semibold">Hyrjet e mallit në KontoSef · {books.data.kasa.business.name}</h2>
                    <PurchasesTab s={books.data.kasa} />
                  </>
                )}
              </>
            )}
            {tab.key === 'proformat' && <DocumentsTab client={client} kind="proforma" from={range.from} to={range.to} onChanged={refresh} />}
            {tab.key === 'faturimi' && <BillingTab client={client} />}
            {tab.key === 'partneret' && <PartnersTab clientId={client.id} clientName={client.name} from={range.from} to={range.to} />}
            {tab.key === 'borxhet' && <DebtsTab client={client} onChanged={refresh} />}
            {tab.key === 'tvsh' && <VatFormTab client={client} />}
            {tab.key === 'kontrolli' && <ComplianceTab client={client} onGo={(t) => go(t)} initialMonth={range.from.slice(0, 7) + '-01'} />}
            {tab.key === 'tvsh_permbledhje' && <VatTab s={s} period={period} />}
            {tab.key === 'konto' && <CoaTab client={client} />}
            {tab.key === 'ditari' && <JournalTab client={client} from={range.from} to={range.to} />}
            {tab.key === 'libri' && <LedgerTab client={client} from={range.from} to={range.to} />}
            {tab.key === 'bilanci' && <TrialBalanceTab client={client} from={range.from} to={range.to} />}
            {tab.key === 'pasqyrat' && <StatementsTab client={client} from={range.from} to={range.to} />}
            {tab.key === 'asetet' && <AssetsTab client={client} />}
            {tab.key === 'mbyllja' && <CloseTab client={client} />}
            {tab.key === 'inventari' && <InventoryTab client={client} kasaLinked={client.link_status === 'approved'} range={range} />}
            {tab.key === 'automjetet' && <VehiclesTab client={client} canDelete={me.accountant?.role !== 'assistant'} />}
            {tab.key === 'dokumentet' && <CompanyDocsTab client={client} canDelete={me.accountant?.role !== 'assistant'} />}
            {tab.key === 'arkiva' && <ArchivePanel clientId={client.id} clientName={client.name} canBackup={me.accountant?.role !== 'assistant'} />}
            {tab.key === 'zyra' && <ClientOfficeTab client={client} me={me} />}
            {tab.key === 'skanimi' && <ScanTab client={client} />}
            {tab.key === 'pagat' && <PayrollTab client={client} />}
            {tab.key === 'librat_atk' && <AtkBooksTab client={client} period={period} />}
            {tab.key === 'wr' && <WrTab client={client} />}
            {tab.key === 'punonjesit' && <HrTab client={client} view="employees" role={me.accountant?.role ?? 'admin'} />}
            {tab.key === 'vijueshmeria' && <HrTab client={client} view="attendance" />}
            {tab.key === 'pushimet' && <HrTab client={client} view="leaves" />}
            {tab.key === 'tatimet' && <TaxesTab client={client} onGo={(t) => go(t)} />}
            {tab.key === 'fitimi' && <ProfitTab s={s} />}
            {tab.key === 'arka' && linked && <CashTab s={s} />}
            {tab.key === 'stoku' && linked && (kasaOpen && books.data?.kasa ? <StockTab s={books.data.kasa} /> : <p className="py-10 text-center text-muted">Duke hapur të dhënat e KontoSef-it…</p>)}
            {tab.key === 'klienti' && <ClientTab client={client} kasaName={books.data?.kasa?.business.name ?? null} onChanged={refresh}  admin={(me.accountant?.role ?? 'admin') === 'admin'} canSign={(me.accountant?.role ?? 'admin') !== 'assistant'} />}
          </div>
        </BooksScopeProvider>
      )}
    </CompanyShell>
  )
}

// ---------------------------------------------------------------------------
// The accountant's documents as a sheet
// ---------------------------------------------------------------------------
function docsSheet(s: { business: { name: string; nui: string | null }; from: string; to: string }, kind: DocKind, docs: Doc[]): Sheet {
  const b = (v: string): Cell => ({ value: v, fontWeight: 'bold' })
  const str = (v: string | null | undefined): Cell => ({ value: v ?? '', type: String })
  const num = (v: number): Cell => ({ value: Math.round(v * 100) / 100, type: Number, format: '0.00' })
  const sum = (f: (d: Doc) => number) => docs.reduce((a, d) => a + f(d), 0)
  return {
    name: kind === 'sale' ? 'Faturat e shitjes' : 'Blerjet dhe shpenzimet',
    widths: [12, 14, 26, 13, 13, 22, 12, 12, 12, 12, 12, 12, 12, 12, 12, 12],
    rows: [
      [b(kind === 'sale' ? 'Faturat e shitjes (të regjistruara nga kontabilisti)' : 'Faturat e blerjes dhe shpenzimet')],
      [str(s.business.name), str(s.business.nui ? `NUI ${s.business.nui}` : '')],
      [str(`Periudha: ${formatDay(s.from)} – ${formatDay(s.to)}`)],
      [],
      [b('Data'), b('Nr.'), b(kind === 'sale' ? 'Blerësi' : 'Furnitori'), b('NUI'), b('Nr. TVSH'), b('Kategoria'), b('Statusi'), b('Baza 18%'), b('TVSH 18%'), b('Baza 8%'), b('TVSH 8%'), b('0%'), b('E liruar'), b('TVSH e pazbritshme'), b('Totali'), b('Mbetet')],
      ...[...docs].reverse().map((d) => [
        str(formatDay(d.doc_date)),
        str(d.doc_no),
        str(d.partner_name),
        str(d.partner_nui),
        str(d.partner_vat),
        str(categoryLabel(kind, d.category)),
        str(d.pay_status ? PAY_STATUS_LABELS[d.pay_status] : PAYMENT_LABELS[d.payment]),
        num(d.net_e),
        num(d.vat_e),
        num(d.net_d),
        num(d.vat_d),
        num(d.amt_c),
        num(d.amt_a),
        num(d.vat_nd),
        num(d.total),
        num(d.open),
      ]),
      [b('Gjithsej'), null, null, null, null, null, null, num(sum((d) => d.net_e)), num(sum((d) => d.vat_e)), num(sum((d) => d.net_d)), num(sum((d) => d.vat_d)), num(sum((d) => d.amt_c)), num(sum((d) => d.amt_a)), num(sum((d) => d.vat_nd)), num(sum((d) => d.total)), num(sum((d) => d.open))],
      [str(`Baza gjithsej ${formatEUR(sum(docNet))} · ${VAT_LABELS.E} / ${VAT_LABELS.D}`)],
    ],
  }
}

// ---------------------------------------------------------------------------
// Client data, KontoSef link, archive / delete
// ---------------------------------------------------------------------------
function ClientTab({ client, kasaName, onChanged, admin, canSign }: { client: Client; kasaName: string | null; onChanged: () => void; admin: boolean; canSign: boolean }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [nui, setNui] = useState(client.nui ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [typed, setTyped] = useState('')
  const backup = useMutation({ mutationFn: async () => downloadJson(`backup-${slug(client.name)}-${new Date().toISOString().slice(0, 10)}.json`, await fetchClientBackup(client.id)) })

  const link = useMutation({ mutationFn: () => requestLink(client.id, nui), onSuccess: onChanged })
  const unlink = useMutation({
    mutationFn: async () => {
      await cancelLink(client.id)
      await setActiveBusiness(null).catch(() => undefined)
    },
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['acc'] })
      void qc.refetchQueries({ queryKey: ['session-context'] })
      onChanged()
    },
  })
  const archive = useMutation({ mutationFn: () => saveClient({ ...client, active: !client.active }), onSuccess: onChanged })
  const remove = useMutation({
    mutationFn: () => deleteClient(client.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['clients'] })
      navigate('/', { replace: true })
    },
  })

  const row = (label: string, value: string | null | undefined) => (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <span className="text-muted">{label}</span>
      <span className="text-right">{value || '—'}</span>
    </div>
  )

  return (
    <div className="grid gap-4 md:gap-5 lg:grid-cols-2 lg:items-start">
      <Card className="p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Të dhënat e klientit</h2>
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" /> Ndrysho
          </Button>
        </div>
        <div className="mt-2">
          {row('Emri', client.name)}
          {row('NUI', client.nui)}
          {row('Nr. i TVSH-së', client.vat_number)}
          {row('TVSH', client.vat_registered ? 'Në sistemin e TVSH-së' : 'Jo në TVSH')}
          {row('Nr. fiskal', client.fiscal_number)}
          {row('Forma juridike', client.legal_form)}
          {row('Përfaqësuesi', client.representative)}
          {row('Regjistruar më', client.registration_date ? formatDay(client.registration_date) : null)}
          {row('Banka / IBAN', [client.bank_name, client.iban].filter(Boolean).join(' · '))}
          {row('Veprimtaria', client.activity)}
          {row('Adresa', [client.address, client.city].filter(Boolean).join(', '))}
          {row('Telefoni', client.phone)}
          {row('Email-i', client.email)}
          {row('Shënim', client.note)}
        </div>
      </Card>

      <div className="flex flex-col gap-4 md:gap-5">
        <BrandCard client={client} canEdit={canSign} />
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-600">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Lidhja me arkën KontoSef</h2>
              <p className="text-sm text-muted">Nëse klienti përdor KontoSef, shitjet, hyrjet e mallit, arka dhe stoku dalin vetë.</p>
            </div>
          </div>
          {client.link_status === 'approved' ? (
            <div className="mt-4 flex flex-col gap-3">
              <p className="rounded-ctl bg-brand-100 px-4 py-3 text-sm text-brand-600">
                E lidhur me <strong>{kasaName ?? 'biznesin në KontoSef'}</strong>
                {client.link_responded_at && ` · miratuar më ${formatKosovoDateTime(client.link_responded_at)}`}. Vetëm lexim.
              </p>
              <Button variant="danger" className="self-start" loading={unlink.isPending} onClick={() => unlink.mutate()}>
                <Unlink className="h-4 w-4" /> Shkëpute nga KontoSef
              </Button>
            </div>
          ) : client.link_status === 'pending' ? (
            <div className="mt-4 flex flex-col gap-3">
              <p className="rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">
                Kërkesa u dërgua{client.link_requested_at && ` më ${formatKosovoDateTime(client.link_requested_at)}`}. Pronari e miraton te KontoSef → Cilësimet → Kontabilisti.
              </p>
              <Button variant="secondary" className="self-start" loading={unlink.isPending} onClick={() => unlink.mutate()}>
                Anulo kërkesën
              </Button>
            </div>
          ) : (
            <form
              className="mt-4 flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                link.mutate()
              }}
            >
              {client.link_status === 'rejected' && <p className="rounded-ctl bg-warn-100 px-4 py-3 text-sm text-warn-700">Pronari e refuzoi kërkesën e fundit.</p>}
              {client.link_status === 'revoked' && <p className="rounded-ctl bg-warn-100 px-4 py-3 text-sm text-warn-700">Pronari e hoqi qasjen. Mund të kërkosh përsëri.</p>}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Input label="NUI e biznesit në KontoSef" inputMode="numeric" maxLength={9} value={nui} onChange={(e) => setNui(e.target.value.replace(/\D/g, ''))} error={link.error ? (link.error as Error).message : null} />
                </div>
                <Button type="submit" className="h-[46px]" loading={link.isPending}>
                  Kërko qasje
                </Button>
              </div>
            </form>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Klienti</h2>
          <p className="mt-1 text-sm text-muted">
            {client.active ? 'Arkivo klientin kur nuk punon më me të – të dhënat ruhen dhe mund ta rikthesh.' : 'Klienti është i arkivuar dhe nuk del te lista kryesore.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" loading={archive.isPending} onClick={() => archive.mutate()}>
              {client.active ? 'Arkivo' : 'Rikthe nga arkivi'}
            </Button>
            {admin && (
              <Button variant="danger" onClick={() => (setTyped(''), setConfirmDelete(true))}>
                Fshi klientin
              </Button>
            )}
          </div>
          {(archive.error || unlink.error) && <p className="mt-3 text-sm text-warn-700">{((archive.error ?? unlink.error) as Error).message}</p>}
        </Card>
      </div>

      <ClientDialog
        value={editing ? { ...client } : null}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false)
          onChanged()
        }}
      />
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Të fshihet ${client.name}?`}
        width="md:max-w-[460px]"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Anulo
            </Button>
            <Button variant="danger" loading={remove.isPending} disabled={typed.trim().toLowerCase() !== client.name.trim().toLowerCase()} onClick={() => remove.mutate()}>
              Fshije përgjithmonë
            </Button>
          </div>
        }
      >
        <p className="text-[15px]">
          Fshihen klienti dhe <strong>të gjitha faturat që ke regjistruar</strong> për të. Kjo nuk kthehet. Të dhënat në arkën KontoSef të biznesit nuk preken. Nëse vetëm nuk punon më me
          të, përdor "Arkivo".
        </p>
        <Button variant="secondary" className="mt-3" loading={backup.isPending} onClick={() => backup.mutate()}>
          Shkarko backup-in para fshirjes
        </Button>
        <div className="mt-3">
          <Input label={`Shkruaj emrin "${client.name}" për ta konfirmuar`} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        {backup.error && <p className="mt-2 text-sm text-warn-700">{(backup.error as Error).message}</p>}
        {remove.error && <p className="mt-3 text-sm text-warn-700">{(remove.error as Error).message}</p>}
      </Dialog>
    </div>
  )
}

/** One line of figures above a list (instead of big stat cards). */
function Facts({ items }: { items: [string, string, string?, boolean?][] }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 border border-line bg-white px-3 py-2 text-[13px]">
      {items.map(([label, value, sub, warn]) => (
        <span key={label} className="flex items-baseline gap-1.5">
          <span className="text-muted">{label}</span>
          <b className={warn ? 'tabular-nums text-warn-700' : 'tabular-nums text-ink'}>{value}</b>
          {sub && <span className="text-[12px] text-muted">({sub})</span>}
        </span>
      ))}
    </div>
  )
}
