// "Puna e sotme" (0067): what the office has to do today across the companies the member sees.
import { supabase } from '@/lib/supabase'
import { formatEUR } from '@/lib/money'

const n = (v: unknown) => (v == null ? 0 : Number(v))

export interface TodayDue {
  client_id: string
  kind: 'sale' | 'purchase'
  count: number
  amount: number
  late_count: number
  late_amount: number
  first_due: string
}

export interface TodayCheck {
  doc_id: string
  client_id: string
  doc_no: string | null
  doc_date: string
  partner_name: string | null
  total: number
  /** nui: the supplier's NUI is missing; no: the invoice number is missing */
  issue: 'nui' | 'no'
  /** deadline of the purchase book of that month (the 20th of the next month) */
  due: string
}

export interface TodayWork {
  today: string
  week_end: string
  can: { receivable: boolean; payable: boolean; checks: boolean }
  receivable: { total: number; overdue: number }
  payable: { total: number; overdue: number }
  due: TodayDue[]
  checks: TodayCheck[]
  clients: { id: string; name: string; workers: string[] }[]
}

/** null before migration 0067: the page then shows deadlines, tasks and requests only. */
export async function fetchTodayWork(): Promise<TodayWork | null> {
  const { data, error } = await supabase.rpc('acc_today_work')
  if (error) {
    if (['PGRST202', '42883'].includes(error.code ?? '')) return null
    throw new Error(error.message)
  }
  const r = data as Record<string, unknown>
  const money = (x: unknown) => {
    const o = (x ?? {}) as Record<string, unknown>
    return { total: n(o.total), overdue: n(o.overdue) }
  }
  return {
    today: String(r.today),
    week_end: String(r.week_end),
    can: (r.can as TodayWork['can']) ?? { receivable: true, payable: true, checks: true },
    receivable: money(r.receivable),
    payable: money(r.payable),
    due: ((r.due as Record<string, unknown>[]) ?? []).map((d) => ({ ...(d as unknown as TodayDue), count: n(d.count), amount: n(d.amount), late_count: n(d.late_count), late_amount: n(d.late_amount) })),
    checks: ((r.checks as Record<string, unknown>[]) ?? []).map((c) => ({ ...(c as unknown as TodayCheck), total: n(c.total) })),
    clients: (r.clients as TodayWork['clients']) ?? [],
  }
}

// ---------------------------------------------------------------------------
// Payment state of a document: what is paid and whether it is late
// ---------------------------------------------------------------------------
export type PayTone = 'paid' | 'neutral' | 'late'

export interface PayState {
  tone: PayTone
  /** "E paguar", "Pjesërisht e paguar · Mbeten 40,00 €", "E papaguar" */
  label: string
  /** "Me vonesë · 12 ditë" when the due date has passed and something is still open */
  late: string | null
  open: number
}

/** One rule for the list, the open invoice and the partner card: neutral before the due date, red after it, green when paid. */
export function payState(d: { total: number; open: number; paid: number; due_date: string | null; doc_date: string; pay_status?: string | null }, today: string): PayState {
  const open = Math.round(d.open * 100) / 100
  if (d.pay_status === 'applied') return { tone: 'paid', label: 'E zbritur', late: null, open: 0 }
  if (Math.abs(open) < 0.01) return { tone: 'paid', label: 'E paguar', late: null, open: 0 }
  const due = d.due_date ?? d.doc_date
  const days = Math.round((Date.parse(today + 'T12:00:00') - Date.parse(due + 'T12:00:00')) / 86_400_000)
  const partial = Math.abs(d.paid) >= 0.01 && Math.abs(open) < Math.abs(d.total) - 0.005
  return {
    tone: days > 0 ? 'late' : 'neutral',
    label: partial ? `Pjesërisht e paguar · Mbeten ${formatEUR(open)}` : 'E papaguar',
    late: days > 0 ? `Me vonesë · ${days} ditë` : null,
    open,
  }
}

export const PAY_TONE_CLASS: Record<PayTone, string> = {
  paid: 'bg-[#E7F6EC] text-[#166534]',
  neutral: 'bg-[#F2F4F7] text-[#344054]',
  late: 'bg-warn-100 text-warn-700',
}
