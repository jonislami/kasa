// 0063 – less typing in the daily work: purchase invoice → stock (own inventory and the KontoSef till), Formulari WR
// per month in the database, company vehicles, partner balances for a period, employee photo and dossier, sales
// invoice by e-mail.
import { supabase } from '@/lib/supabase'
import { MIGRATION_HINT } from './brand'
import { EmailNotConfigured } from './notify'
import type { VatCode } from '@/lib/vat'

export const DAILY_MIGRATION = MIGRATION_HINT.replace('0059_acc_recurring_billing_stamp', '0063_acc_daily_work')
const NO_MIGRATION = ['42P01', 'PGRST205', 'PGRST202', '42883', '42703']
export class DailyNotMigrated extends Error {
  constructor() {
    super(DAILY_MIGRATION)
  }
}
export class DuplicateStock extends Error {}
function fail(error: { code?: string; message: string; hint?: string | null }): never {
  if (NO_MIGRATION.includes(error.code ?? '')) throw new DailyNotMigrated()
  if (error.hint === 'duplicate') throw new DuplicateStock(error.message)
  throw new Error(error.message)
}
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) fail(error)
  return data as T
}
const n = (v: unknown) => (v == null ? 0 : Number(v))
const nn = (v: unknown) => (v == null ? null : Number(v))
const safeName = (name: string) => name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80)

// ---------------------------------------------------------------------------
// 1. Purchase invoice → stock
// ---------------------------------------------------------------------------
export interface KasaProduct {
  id: string
  kind: 'product' | 'service'
  name: string
  barcode: string | null
  unit: string
  vat_code: VatCode
  sale_price: number
  purchase_price: number | null
  stock: number
}
export const fetchKasaProducts = (clientId: string) =>
  rpc<KasaProduct[]>('acc_kasa_products', { p_client: clientId }).then((r) =>
    (r ?? []).map((p) => ({ ...p, sale_price: n(p.sale_price), purchase_price: nn(p.purchase_price), stock: n(p.stock) })),
  )
export interface KasaEntry {
  id: string
  entry_no: number | null
  status: string
  items: number
  total: number
  confirmed_at: string | null
}
export const fetchKasaEntryOf = (docId: string) => rpc<KasaEntry | null>('acc_kasa_entry_of', { p_doc: docId })

export interface KasaEntryLine {
  product_id?: string
  new_product?: { name: string; barcode?: string | null; unit?: string | null; sale_price?: number | null; vat_code?: VatCode }
  quantity: number
  /** with VAT, as in the till */
  unit_cost: number
}
export const kasaStockEntry = (docId: string, lines: KasaEntryLine[]) =>
  rpc<{ entry_id: string; entry_no: number; items: number; new_products: number }>('acc_kasa_stock_entry', { p: { doc_id: docId, lines } })

export interface InventoryInLine {
  item_id?: string
  new_item?: { name: string; sku?: string | null; barcode?: string | null; unit?: string | null; vat_code?: VatCode; sale_price?: number | null }
  qty: number
  /** without VAT */
  unit_cost: number
  description?: string
}
export const inventoryInFromDoc = (docId: string, lines: InventoryInLine[], warehouseId?: string | null) =>
  rpc<number>('acc_stock_in_from_doc', { p: { doc_id: docId, warehouse_id: warehouseId ?? null, lines } })

/** Words of a name, for matching an invoice line to a product. */
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1)

/** The best product for an invoice line: barcode / code in the text, the same name, or most words in common. */
export function matchProduct<T extends { id: string; name: string; barcode?: string | null; sku?: string | null }>(description: string, list: T[]): T | null {
  const text = description.toLowerCase()
  for (const p of list) {
    if (p.barcode && p.barcode.length >= 6 && text.includes(p.barcode.toLowerCase())) return p
    if (p.sku && p.sku.length >= 3 && text.includes(p.sku.toLowerCase())) return p
  }
  const exact = list.find((p) => p.name.trim().toLowerCase() === text.trim())
  if (exact) return exact
  const w = new Set(words(description))
  if (!w.size) return null
  let best: T | null = null
  let score = 0
  for (const p of list) {
    const pw = words(p.name)
    if (!pw.length) continue
    const common = pw.filter((x) => w.has(x)).length
    const s = common / Math.max(pw.length, w.size)
    if (common >= 2 && s > score) {
      best = p
      score = s
    }
  }
  return score >= 0.6 ? best : null
}

/** A barcode written in an invoice line (8–14 digits). */
export const barcodeIn = (description: string) => description.match(/\b\d{8,14}\b/)?.[0] ?? null

// ---------------------------------------------------------------------------
// 2. Formulari WR
// ---------------------------------------------------------------------------
export interface WrMonth<R> {
  month: string
  rows: R[] | null
  saved: boolean
  carried_from: string | null
}
export const fetchWrMonth = <R>(clientId: string, month: string) => rpc<WrMonth<R>>('acc_wr_get', { p_client: clientId, p_month: month })
export const saveWrMonth = <R>(clientId: string, month: string, rows: R[]) => rpc<void>('acc_wr_save', { p_client: clientId, p_month: month, p_rows: rows })
export const deleteWrMonth = (clientId: string, month: string) => rpc<void>('acc_wr_delete', { p_client: clientId, p_month: month })

// ---------------------------------------------------------------------------
// 3. Vehicles
// ---------------------------------------------------------------------------
export type Fuel = 'diesel' | 'petrol' | 'lpg' | 'hybrid' | 'electric' | 'other'
export const FUELS: Record<Fuel, string> = { diesel: 'Naftë', petrol: 'Benzinë', lpg: 'Gaz (LPG)', hybrid: 'Hibrid', electric: 'Elektrik', other: 'Tjetër' }
export interface Vehicle {
  id: string
  client_id: string
  plate: string
  make: string | null
  model: string | null
  year: number | null
  vin: string | null
  fuel: Fuel | null
  driver: string | null
  odometer: number | null
  odometer_date: string | null
  registration_expires: string | null
  insurance_expires: string | null
  insurance_company: string | null
  inspection_expires: string | null
  next_service_date: string | null
  next_service_km: number | null
  note: string | null
  active: boolean
}
export type VehicleInput = Omit<Vehicle, 'id' | 'client_id' | 'odometer_date'> & { id?: string }

export async function fetchVehicles(clientId: string): Promise<Vehicle[]> {
  const { data, error } = await supabase.from('acc_vehicles').select('*').eq('client_id', clientId).order('plate')
  if (error) fail(error)
  return (data ?? []) as Vehicle[]
}
export const saveVehicle = (clientId: string, v: VehicleInput) => rpc<string>('acc_vehicle_save', { p: { ...v, client_id: clientId } })
export const deleteVehicle = (id: string) => rpc<void>('acc_vehicle_delete', { p_id: id })

export type ServiceKind = 'service' | 'repair' | 'tires' | 'inspection' | 'registration' | 'insurance' | 'other'
export const SERVICE_KINDS: Record<ServiceKind, string> = {
  service: 'Servis i rregullt',
  repair: 'Riparim',
  tires: 'Gomat',
  inspection: 'Kontrolli teknik',
  registration: 'Regjistrimi',
  insurance: 'Sigurimi',
  other: 'Tjetër',
}
export interface VehicleService {
  id: string
  vehicle_id: string
  service_date: string
  kind: ServiceKind
  odometer: number | null
  description: string
  workshop: string | null
  cost: number | null
  doc_id: string | null
}
export async function fetchVehicleServices(vehicleId: string): Promise<VehicleService[]> {
  const { data, error } = await supabase
    .from('acc_vehicle_services')
    .select('id, vehicle_id, service_date, kind, odometer, description, workshop, cost, doc_id')
    .eq('vehicle_id', vehicleId)
    .order('service_date', { ascending: false })
  if (error) fail(error)
  return ((data ?? []) as VehicleService[]).map((s) => ({ ...s, cost: nn(s.cost) }))
}
export interface ServiceInput {
  id?: string
  vehicle_id: string
  service_date: string
  kind: ServiceKind
  odometer: number | null
  description: string
  workshop: string | null
  cost: number | null
  /** for inspection / registration / insurance: the new expiry date of the vehicle */
  valid_until?: string | null
  next_service_date?: string | null
  next_service_km?: number | null
}
export const saveVehicleService = (p: ServiceInput) => rpc<string>('acc_vehicle_service_save', { p })
export const deleteVehicleService = (id: string) => rpc<void>('acc_vehicle_service_delete', { p_id: id })

export type VehicleDeadline = 'registration' | 'insurance' | 'inspection' | 'service' | 'service_km'
export const DEADLINE_LABEL: Record<VehicleDeadline, string> = {
  registration: 'Regjistrimi',
  insurance: 'Sigurimi',
  inspection: 'Kontrolli teknik',
  service: 'Servisi',
  service_km: 'Servisi (km)',
}
export interface VehicleAlert {
  vehicle_id: string
  client_id: string
  client_name: string
  plate: string
  name: string
  what: VehicleDeadline
  due: string | null
  km_left: number | null
}
export const fetchVehicleAlerts = (days = 30) => rpc<VehicleAlert[]>('acc_vehicle_alerts', { p_days: days }).then((r) => r ?? [])

/** Deadlines of one vehicle that are due within `days` (expired ones too), or within 1000 km of the next service. */
export function vehicleDeadlines(v: Vehicle, today: string, days = 30): { what: VehicleDeadline; due: string | null; left: number; km_left?: number }[] {
  const out: { what: VehicleDeadline; due: string | null; left: number; km_left?: number }[] = []
  const t = Date.parse(today)
  const add = (what: VehicleDeadline, due: string | null) => {
    if (!due) return
    const left = Math.round((Date.parse(due) - t) / 86_400_000)
    if (left <= days) out.push({ what, due, left })
  }
  if (v.active) {
    add('registration', v.registration_expires)
    add('insurance', v.insurance_expires)
    add('inspection', v.inspection_expires)
    add('service', v.next_service_date)
    if (v.next_service_km != null && v.odometer != null && v.next_service_km - v.odometer <= 1000)
      out.push({ what: 'service_km', due: null, left: 0, km_left: v.next_service_km - v.odometer })
  }
  return out.sort((a, b) => a.left - b.left)
}

// ---------------------------------------------------------------------------
// 4. Partner balances
// ---------------------------------------------------------------------------
export interface OpenDoc {
  id: string
  doc_no: string | null
  doc_date: string
  due_date: string
  total: number
  paid: number
  open: number
  days: number
}
export interface PartnerBalance {
  partner_id: string | null
  name: string
  nui: string | null
  opening: number
  invoiced: number
  credited: number
  paid: number
  closing: number
  overdue: number
  docs: number
  open_docs: OpenDoc[]
}
export async function fetchPartnerBalances(clientId: string, side: 'receivable' | 'payable', from: string, to: string, partnerId?: string | null): Promise<PartnerBalance[]> {
  const r = await rpc<{ partners: PartnerBalance[] }>('acc_partner_balances', { p_client: clientId, p_side: side, p_from: from, p_to: to, p_partner: partnerId ?? null })
  return (r?.partners ?? []).map((p) => ({
    ...p,
    opening: n(p.opening),
    invoiced: n(p.invoiced),
    credited: n(p.credited),
    paid: n(p.paid),
    closing: n(p.closing),
    overdue: n(p.overdue),
    docs: n(p.docs),
    open_docs: (p.open_docs ?? []).map((d) => ({ ...d, total: n(d.total), paid: n(d.paid), open: n(d.open), days: n(d.days) })),
  }))
}

// ---------------------------------------------------------------------------
// 5. Employee photo and dossier
// ---------------------------------------------------------------------------
export type EmpFileCategory = 'contract' | 'annex' | 'certificate' | 'leave_decision' | 'id_document' | 'diploma' | 'medical' | 'termination' | 'other'
export const EMP_FILE_CATEGORIES: Record<EmpFileCategory, string> = {
  contract: 'Kontrata e punës',
  annex: 'Aneks i kontratës',
  certificate: 'Certifikata',
  leave_decision: 'Vendim pushimi',
  id_document: 'Letërnjoftimi',
  diploma: 'Diploma',
  medical: 'Raport mjekësor',
  termination: 'Ndërprerja e kontratës',
  other: 'Të tjera',
}
export type FileAccess = 'all' | 'accountants' | 'admin'
export const FILE_ACCESS: Record<FileAccess, string> = {
  all: 'Të gjithë në zyrë',
  accountants: 'Administratori dhe kontabilistët',
  admin: 'Vetëm administratori',
}
export interface EmployeeFile {
  id: string
  employee_id: string
  category: EmpFileCategory
  name: string
  doc_date: string | null
  access: FileAccess
  note: string | null
  path: string
  file_name: string
  mime: string | null
  size_bytes: number | null
  created_at: string
}
export type EmployeeFileMeta = Pick<EmployeeFile, 'category' | 'name' | 'doc_date' | 'access' | 'note'>

export async function fetchEmployeeFiles(employeeId: string): Promise<EmployeeFile[]> {
  const { data, error } = await supabase
    .from('acc_employee_files')
    .select('id, employee_id, category, name, doc_date, access, note, path, file_name, mime, size_bytes, created_at')
    .eq('employee_id', employeeId)
    .order('created_at', { ascending: false })
  if (error) fail(error)
  return (data ?? []) as EmployeeFile[]
}
export async function uploadEmployeeFile(clientId: string, employeeId: string, file: File, meta: EmployeeFileMeta): Promise<void> {
  if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name}: më i madh se 25 MB`)
  const path = `${clientId}/punonjesit/${employeeId}/${crypto.randomUUID()}-${safeName(file.name)}`
  const up = await supabase.storage.from('acc-files').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false })
  if (up.error) throw new Error(`${file.name}: nuk u ngarkua (${up.error.message})`)
  const { error } = await supabase.rpc('acc_employee_file_save', {
    p: { employee_id: employeeId, path, file_name: file.name, mime: file.type || null, size_bytes: file.size, ...meta },
  })
  if (error) {
    await supabase.storage.from('acc-files').remove([path])
    fail(error)
  }
}
export const saveEmployeeFile = (id: string, meta: EmployeeFileMeta) => rpc<string>('acc_employee_file_save', { p: { id, ...meta } })
export async function deleteEmployeeFile(id: string): Promise<void> {
  const path = await rpc<string>('acc_employee_file_delete', { p_id: id })
  await supabase.storage.from('acc-files').remove([path])
}
export async function fileUrl(path: string, download?: string): Promise<string> {
  const { data, error } = await supabase.storage.from('acc-files').createSignedUrl(path, 300, download ? { download } : undefined)
  if (error || !data) throw new Error('Skedari nuk u hap')
  return data.signedUrl
}

/** Makes the photo square (max 512 px, JPEG) so it stays small. */
async function squarePhoto(file: File): Promise<Blob> {
  const img = await createImageBitmap(file)
  const side = Math.min(img.width, img.height)
  const size = Math.min(512, side)
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Fotografia nuk u përpunua'))), 'image/jpeg', 0.85))
}
export async function setEmployeePhoto(clientId: string, employeeId: string, file: File | null): Promise<void> {
  let path: string | null = null
  if (file) {
    if (!file.type.startsWith('image/')) throw new Error('Zgjidh një fotografi (JPG, PNG)')
    const blob = await squarePhoto(file)
    path = `${clientId}/punonjesit/${employeeId}/foto-${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from('acc-files').upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (up.error) throw new Error(`Fotografia nuk u ngarkua (${up.error.message})`)
  }
  const { data, error } = await supabase.rpc('acc_employee_photo', { p_employee: employeeId, p_path: path })
  if (error) {
    if (path) await supabase.storage.from('acc-files').remove([path])
    fail(error)
  }
  if (data) await supabase.storage.from('acc-files').remove([data as string])
}
/** photo_path of the employees of a company (null before the migration). */
export async function fetchEmployeePhotos(clientId: string): Promise<Record<string, string>> {
  const { data, error } = await supabase.from('acc_employees').select('id, photo_path').eq('client_id', clientId).not('photo_path', 'is', null)
  if (error) return {}
  return Object.fromEntries(((data ?? []) as { id: string; photo_path: string }[]).map((r) => [r.id, r.photo_path]))
}

// ---------------------------------------------------------------------------
// 6. Sales invoice by e-mail
// ---------------------------------------------------------------------------
export const fetchDocEmailDefault = (docId: string) => rpc<string | null>('acc_doc_email_default', { p_doc: docId })
export interface DocEmail {
  id: number
  recipients: string[]
  subject: string
  status: 'queued' | 'sent' | 'failed' | 'skipped'
  error: string | null
  created_at: string
  sent_by_name: string | null
}
export const fetchDocEmailLog = (docId: string) => rpc<DocEmail[]>('acc_doc_email_log', { p_doc: docId }).then((r) => r ?? [])

/** Sends the invoice with its PDF (base64) through the Edge Function acc-notify. */
export async function sendInvoiceEmail(docId: string, to: string[], message: string, pdf: { filename: string; base64: string }): Promise<void> {
  const { error } = await supabase.functions.invoke('acc-notify', {
    body: { kind: 'sales_invoice', id: docId, extra: { to, message }, attachment: { filename: pdf.filename, content: pdf.base64 } },
  })
  if (!error) return
  let msg = error.message
  let status = 0
  const ctx = (error as { context?: Response }).context
  if (ctx && typeof ctx.json === 'function') {
    status = ctx.status
    try {
      const b = (await ctx.json()) as { error?: string }
      if (b?.error) msg = b.error
    } catch {
      /* keep the generic message */
    }
  }
  if (status === 503 || /nuk janë konfiguruar/.test(msg)) throw new EmailNotConfigured(msg)
  if (/Failed to send|404/i.test(msg)) throw new EmailNotConfigured('Shërbimi i email-eve (Edge Function acc-notify) nuk është vendosur ende në Supabase.')
  if (/Lloji nuk vlen/.test(msg)) throw new DailyNotMigrated()
  throw new Error(msg)
}
