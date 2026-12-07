import { useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { AccountingNotMigrated } from '@/features/accounting/api'
import { type AccMe } from './api'
import { ClientPage } from './ClientPage'
import { PasswordDialog, TopShell } from './ClientsPage'
import { OfficeWorkPanel } from './OfficeWorkPanel'
import { useOfficeSync } from './OfficePanels'
import { kosovoDateISO } from '@/lib/clock'
import { monthStart } from '@/features/accounting/api'

/**
 * Kontabiliteti i zyrës: the office's own books, kept apart from the clients' books, all in one place – its pages
 * (overview, contracts, work done, billing the clients, expenses) and the whole menu of a company for the office
 * (sales and purchase books, bank, partners, payroll, employees, ledger, taxes…). The office administrator only;
 * the rest of the team registers the work done.
 */
export function OfficeAccountingPage({ me }: { me: AccMe }) {
  const admin = (me.accountant?.role ?? 'admin') === 'admin'
  const sync = useOfficeSync(admin)
  const { tab } = useParams<{ tab?: string }>()
  const [pw, setPw] = useState(false)
  const [month, setMonth] = useState(() => monthStart(kosovoDateISO()))
  if (admin && sync.data?.company_id) return <ClientPage me={me} officeId={sync.data.company_id} />
  if (!admin && tab && tab !== 'punet') return <Navigate to="/kontabiliteti/punet" replace />
  return (
    <TopShell me={me} onPassword={() => setPw(true)} title="Kontabiliteti i zyrës">
      <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4">
        {!admin ? (
          <OfficeWorkPanel admin={false} month={month} onMonth={setMonth} />
        ) : sync.isLoading ? (
          <p className="py-16 text-center text-muted">Duke hapur librat e zyrës…</p>
        ) : sync.error instanceof AccountingNotMigrated ? (
          <p className="rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">Moduli kërkon migrimin 0062 në Supabase.</p>
        ) : (
          <p className="rounded-ctl bg-warn-100 px-4 py-3 text-sm text-warn-700">{(sync.error as Error | null)?.message ?? 'Librat e zyrës nuk u hapën.'}</p>
        )}
      </div>
      <PasswordDialog open={pw} onClose={() => setPw(false)} />
    </TopShell>
  )
}

