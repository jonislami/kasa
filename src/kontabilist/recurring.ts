// Mass billing (0059): the regular items of each customer and one sales invoice per customer for a month.
import { supabase } from '@/lib/supabase'
import { MIGRATION_HINT } from './brand'
import type { VatCode } from '@/lib/vat'

const NO_MIGRATION = ['42P01', 'PGRST205', 'PGRST202', '42883', '42703']

function fail(error: { code?: string; message: string }): never {
  if (NO_MIGRATION.includes(error.code ?? '')) throw new Error(MIGRATION_HINT)
  throw new Error(error.message)
}

export interface RecurringItem {
  id?: string
  partner_id: string
  description: string
  unit: string
  quantity: number
  unit_price: number // without VAT
  discount_pct: number
  vat_code: VatCode
}

const n = (v: unknown) => Number(v ?? 0)

export async function fetchRecurring(clientId: string): Promise<RecurringItem[]> {
  const { data, error } = await supabase
    .from('acc_recurring_items')
    .select('id, partner_id, description, unit, quantity, unit_price, discount_pct, vat_code, position')
    .eq('client_id', clientId)
    .order('position')
  if (error) fail(error)
  return (data ?? []).map((r) => ({ ...(r as RecurringItem), quantity: n(r.quantity), unit_price: n(r.unit_price), discount_pct: n(r.discount_pct) }))
}

export async function saveRecurring(clientId: string, partnerId: string, items: Omit<RecurringItem, 'id' | 'partner_id'>[]): Promise<void> {
  const { error } = await supabase.rpc('acc_save_recurring', { p_client: clientId, p_partner: partnerId, p_items: items })
  if (error) fail(error)
}

export const billingKey = (month: string) => `rec:${month.slice(0, 7)}`

/** Invoices already created by the billing of this month, by customer. */
export async function fetchBilled(clientId: string, month: string): Promise<Map<string, { id: string; doc_no: string; total: number }>> {
  const { data, error } = await supabase.from('acc_documents').select('id, partner_id, doc_no, total').eq('client_id', clientId).eq('billing_key', billingKey(month))
  if (error) fail(error)
  return new Map((data ?? []).map((d) => [d.partner_id as string, { id: d.id as string, doc_no: d.doc_no as string, total: n(d.total) }]))
}

export interface BillResult {
  created: { partner_id: string; name: string; doc_id: string; doc_no: string }[]
  skipped: { partner_id: string; name: string; doc_id: string; doc_no: string }[]
  failed: { partner_id: string; name: string | null; error: string }[]
}

export async function billRecurring(clientId: string, month: string, partnerIds: string[], issueDate: string, dueDays: number): Promise<BillResult> {
  const { data, error } = await supabase.rpc('acc_bill_recurring', { p_client: clientId, p_month: month, p_partners: partnerIds, p_issue: issueDate, p_due_days: dueDays })
  if (error) fail(error)
  return data as BillResult
}

/** Amounts of a list of items, as the invoice computes them (per line: net rounded to cents, VAT once per rate). */
export function itemsTotal(items: Pick<RecurringItem, 'quantity' | 'unit_price' | 'discount_pct' | 'vat_code'>[]) {
  const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
  const net: Record<VatCode, number> = { E: 0, D: 0, C: 0, A: 0 }
  for (const i of items) net[i.vat_code] = r2(net[i.vat_code] + r2(i.quantity * i.unit_price * (1 - (i.discount_pct || 0) / 100)))
  const vat = r2(r2(net.E * 0.18) + r2(net.D * 0.08))
  const base = r2(net.E + net.D + net.C + net.A)
  return { base, vat, total: r2(base + vat) }
}
