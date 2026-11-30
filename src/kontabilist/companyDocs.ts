// "Dokumentet e kompanisë" (0060): the company's own documents – vehicle registrations, contracts, business
// certificates, insurance policies… – with name, category, reference (plate, policy no.) and expiry date.
import { supabase } from '@/lib/supabase'
import { MIGRATION_HINT } from './brand'

export const COMPANY_DOCS_MIGRATION = MIGRATION_HINT.replace('0059_acc_recurring_billing_stamp', '0060_acc_company_docs_bank')
const NO_MIGRATION = ['42P01', 'PGRST205', 'PGRST202', '42883']
function fail(error: { code?: string; message: string }): never {
  if (NO_MIGRATION.includes(error.code ?? '')) throw new Error(COMPANY_DOCS_MIGRATION)
  throw new Error(error.message)
}

export type CompanyDocCategory = 'vehicle' | 'contract' | 'certificate' | 'insurance' | 'license' | 'property' | 'bank' | 'employee' | 'other'
export const COMPANY_DOC_CATEGORIES: Record<CompanyDocCategory, { label: string; reference: string }> = {
  vehicle: { label: 'Automjete (libreza)', reference: 'Targa' },
  contract: { label: 'Kontrata', reference: 'Nr. i kontratës / pala tjetër' },
  certificate: { label: 'Certifikata e biznesit', reference: 'Nr. i certifikatës' },
  insurance: { label: 'Polica sigurimi', reference: 'Nr. i policës / targa' },
  license: { label: 'Leje dhe licenca', reference: 'Nr. i lejes' },
  property: { label: 'Prona dhe qiraja', reference: 'Adresa / nr. i parcelës' },
  bank: { label: 'Banka dhe kredi', reference: 'Nr. i llogarisë / kredisë' },
  employee: { label: 'Punonjësit', reference: 'Emri i punonjësit' },
  other: { label: 'Të tjera', reference: 'Referenca' },
}

export interface CompanyDoc {
  id: string
  client_id: string
  name: string
  category: CompanyDocCategory
  reference: string | null
  issued_on: string | null
  expires_on: string | null
  note: string | null
  path: string
  file_name: string
  mime: string | null
  size_bytes: number | null
  created_at: string
}
export type CompanyDocMeta = Pick<CompanyDoc, 'name' | 'category' | 'reference' | 'issued_on' | 'expires_on' | 'note'>

export async function fetchCompanyDocs(clientId: string): Promise<CompanyDoc[]> {
  const { data, error } = await supabase
    .from('acc_company_docs')
    .select('id, client_id, name, category, reference, issued_on, expires_on, note, path, file_name, mime, size_bytes, created_at')
    .eq('client_id', clientId)
    .order('name')
  if (error) fail(error)
  return (data ?? []) as CompanyDoc[]
}

export async function uploadCompanyDoc(clientId: string, file: File, meta: CompanyDocMeta): Promise<void> {
  if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name}: më i madh se 25 MB`)
  const safe = file.name.normalize('NFD').replace(/[^\w.-]+/g, '_').slice(-80)
  const path = `${clientId}/kompania/${crypto.randomUUID()}-${safe}`
  const up = await supabase.storage.from('acc-files').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false })
  if (up.error) throw new Error(`${file.name}: nuk u ngarkua (${up.error.message})`)
  const { error } = await supabase.rpc('acc_company_doc_save', { p: { client_id: clientId, path, file_name: file.name, mime: file.type || null, size_bytes: file.size, ...meta } })
  if (error) {
    await supabase.storage.from('acc-files').remove([path])
    fail(error)
  }
}

export async function saveCompanyDoc(id: string, meta: CompanyDocMeta): Promise<void> {
  const { error } = await supabase.rpc('acc_company_doc_save', { p: { id, ...meta } })
  if (error) fail(error)
}

export async function deleteCompanyDoc(id: string): Promise<void> {
  const { data, error } = await supabase.rpc('acc_company_doc_delete', { p_id: id })
  if (error) fail(error)
  await supabase.storage.from('acc-files').remove([data as string])
}

/** A link valid for 5 minutes: to open the file, or (download) to save it under its own name. */
export async function companyDocUrl(d: Pick<CompanyDoc, 'path' | 'file_name'>, download = false): Promise<string> {
  const { data, error } = await supabase.storage.from('acc-files').createSignedUrl(d.path, 300, download ? { download: d.file_name } : undefined)
  if (error || !data) throw new Error('Skedari nuk u hap')
  return data.signedUrl
}

/** Days until the document expires (negative: expired); null when it has no expiry date. */
export function daysToExpiry(expires: string | null, today: string): number | null {
  if (!expires) return null
  return Math.round((Date.parse(expires + 'T12:00:00') - Date.parse(today + 'T12:00:00')) / 86_400_000)
}

/** Search in name, reference (plate, policy no.), note, file name and category – accents and spaces ignored. */
export function matchesDoc(d: CompanyDoc, q: string): boolean {
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[\s-]+/g, '')
  const needle = norm(q)
  if (!needle) return true
  return [d.name, d.reference ?? '', d.note ?? '', d.file_name, COMPANY_DOC_CATEGORIES[d.category]?.label ?? ''].some((v) => norm(v).includes(needle))
}
