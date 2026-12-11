// The office bills its client companies (0023 + 0062, used again for "Kontrata dhe faturimi" on the company's card):
// the contract (monthly fee, services in the fee or billed apart), extra work approved by the office administrator and the
// monthly invoice that brings them together. The database bills a contract month once (unique client + period) and a work
// once (invoice_id); the same functions issue the invoices one company at a time or for all of them.
import { supabase } from '@/lib/supabase'
import { AccountingNotMigrated } from '@/features/accounting/api'

function fail(error: { code?: string; message: string }): never {
  if (['PGRST202', '42883', '42P01', 'PGRST205'].includes(error.code ?? '')) throw new AccountingNotMigrated()
  throw new Error(error.message)
}
const n = (v: unknown) => (v == null ? 0 : Number(v))
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) fail(error)
  return data as T
}

export type ContractStatus = 'active' | 'suspended' | 'ended'
export const CONTRACT_STATUS: Record<ContractStatus, { label: string; tone: 'success' | 'amber' | 'neutral' }> = {
  active: { label: 'Aktive', tone: 'success' },
  suspended: { label: 'E pezulluar', tone: 'amber' },
  ended: { label: 'E përfunduar', tone: 'neutral' },
}

/** A service of the contract: in the monthly fee, or billed apart at its price (with VAT). */
export interface ContractItem {
  id?: string
  name: string
  included: boolean
  price: number
  vat_rate: number
}

export interface Contract {
  id: string
  client_id: string
  start_date: string
  end_date: string | null
  monthly_fee: number
  vat_rate: number
  services: string | null
  billing_day: number
  payment_days: number
  active: boolean
  note: string | null
  status: ContractStatus
  items: ContractItem[]
}

const toContract = (c: Record<string, unknown> | null): Contract | null =>
  c
    ? {
        ...(c as unknown as Contract),
        monthly_fee: n(c.monthly_fee),
        vat_rate: n(c.vat_rate),
        billing_day: n(c.billing_day) || 1,
        payment_days: n(c.payment_days),
        status: (c.status as ContractStatus | undefined) ?? (c.active ? 'active' : 'suspended'),
        items: ((c.items as Record<string, unknown>[] | undefined) ?? []).map((i) => ({ ...(i as unknown as ContractItem), price: n(i.price), vat_rate: n(i.vat_rate) })),
      }
    : null

export const saveContract = (p: Omit<Partial<Contract>, 'items'> & { client_id: string; items?: Omit<ContractItem, 'id'>[] }) => rpc<string>('acc_contract_save', { p })

export interface OfficeInvoiceRow {
  id: string
  inv_no: string
  issue_date: string
  due_date: string | null
  total: number
  paid: number
  status: 'open' | 'paid' | 'cancelled'
  description: string
}

export interface ClientContract {
  contract: Contract | null
  /** what the company still owes the office */
  open: number
  invoices: OfficeInvoiceRow[]
}

/** null: only the office administrator sees the contracts and the office's invoices. */
export async function fetchClientContract(clientId: string): Promise<ClientContract | null> {
  const r = await rpc<Record<string, unknown> | null>('acc_client_contract', { p_client: clientId })
  if (!r) return null
  return {
    contract: toContract(r.contract as Record<string, unknown> | null),
    open: n(r.open),
    invoices: ((r.invoices as Record<string, unknown>[]) ?? []).map((i) => ({ ...(i as unknown as OfficeInvoiceRow), total: n(i.total), paid: n(i.paid) })),
  }
}

export const addOfficePayment = (p: { invoice_id: string; pay_date?: string; amount?: number; method?: 'cash' | 'bank'; note?: string }) => rpc<void>('acc_office_payment_add', { p })
export const cancelOfficeInvoice = (id: string) => rpc<void>('acc_office_invoice_cancel', { p_id: id })

// ---------------------------------------------------------------------------
// Extra work
// ---------------------------------------------------------------------------
export type WorkBilling = 'included' | 'next' | 'separate'
export type WorkStatus = 'done' | 'pending' | 'approved' | 'billed'
export const WORK_BILLING: Record<WorkBilling, string> = {
  included: 'Përfshihet në kontratë',
  next: 'Në faturën e radhës',
  separate: 'Faturë e veçantë',
}
export const WORK_STATUS: Record<WorkStatus, { label: string; tone: 'success' | 'amber' | 'neutral' | 'info' }> = {
  done: { label: 'E kryer', tone: 'success' },
  pending: { label: 'Pret miratimin', tone: 'amber' },
  approved: { label: 'E miratuar', tone: 'info' },
  billed: { label: 'E faturuar', tone: 'neutral' },
}

export interface OfficeWork {
  id: string
  client_id: string
  work_date: string
  service: string
  description: string | null
  quantity: number
  unit_price: number
  vat_rate: number
  total: number
  billing: WorkBilling
  status: WorkStatus
  invoice_id: string | null
  inv_no: string | null
  created_name: string | null
}
/** status 'open': not billed yet (waiting for approval or approved) up to `to`. */
export async function fetchOfficeWork(from: string, to: string, clientId: string | null, status: 'all' | 'open' | WorkStatus): Promise<OfficeWork[]> {
  const rows = await rpc<Record<string, unknown>[]>('acc_office_work_list', { p_from: from, p_to: to, p_client: clientId, p_status: status })
  return (rows ?? []).map((w) => ({ ...(w as unknown as OfficeWork), quantity: n(w.quantity), unit_price: n(w.unit_price), vat_rate: n(w.vat_rate), total: n(w.total) }))
}
export const saveOfficeWork = (p: {
  id?: string
  client_id: string
  work_date: string
  service: string
  description?: string | null
  quantity: number
  unit_price: number
  vat_rate: number
  billing: WorkBilling
  approve?: boolean
}) => rpc<string>('acc_office_work_save', { p })
export const approveOfficeWork = (ids: string[], approve = true) => rpc<number>('acc_office_work_approve', { p_ids: ids, p_approve: approve })
export const deleteOfficeWork = (id: string) => rpc<void>('acc_office_work_delete', { p_id: id })
/** Approved work billed apart: an invoice of its own. */
export const invoiceOfficeWork = (ids: string[], date?: string) => rpc<{ id: string; inv_no: string }>('acc_office_work_invoice', { p_ids: ids, p_date: date ?? null })

// ---------------------------------------------------------------------------
// The monthly invoice (the same billing as for all companies at once)
// ---------------------------------------------------------------------------
export interface BillingWork {
  id: string
  work_date: string
  service: string
  description: string | null
  quantity: number
  unit_price: number
  vat_rate: number
  total: number
}
export interface BillingRow {
  client_id: string
  client_name: string
  bill_date: string
  due: boolean
  payment_days: number
  /** the month's fee when it is not billed yet (0 when billed or the contract does not bill that month) */
  fee: number
  vat_rate: number
  services: string | null
  /** the invoice of this month's fee, when it is already issued */
  billed_inv: string | null
  contract_status: ContractStatus | null
  works: BillingWork[]
  total: number
}
export async function fetchBillingPreview(month: string): Promise<BillingRow[]> {
  const rows = await rpc<Record<string, unknown>[]>('acc_office_billing_preview', { p_month: month })
  return (rows ?? []).map((r) => ({
    ...(r as unknown as BillingRow),
    fee: n(r.fee),
    vat_rate: n(r.vat_rate),
    total: n(r.total),
    payment_days: n(r.payment_days),
    works: ((r.works as Record<string, unknown>[]) ?? []).map((w) => ({ ...(w as unknown as BillingWork), quantity: n(w.quantity), unit_price: n(w.unit_price), vat_rate: n(w.vat_rate), total: n(w.total) })),
  }))
}
export interface BillingResult {
  issued: number
  invoices: { id: string; inv_no: string; client_name: string }[]
  skipped: { client_name: string; reason: string }[]
}
export const issueBilling = (month: string, clientIds: string[] | null) => rpc<BillingResult>('acc_office_billing_issue', { p_month: month, p_clients: clientIds })
