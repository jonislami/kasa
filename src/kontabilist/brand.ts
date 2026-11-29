// Logo, stamp and signature of each business (acc_client_brand, 0059): printed on its sales invoices and leave decisions.
import { useQuery } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'

export type BrandKind = 'logo' | 'stamp' | 'signature'
export interface Brand {
  logo: string | null
  stamp: string | null
  signature: string | null
}
export const BRAND_LABELS: Record<BrandKind, string> = { logo: 'Logoja', stamp: 'Vula', signature: 'Nënshkrimi' }

const NO_MIGRATION = ['42P01', 'PGRST205', 'PGRST202', '42883']
export const MIGRATION_HINT = 'Kjo pjesë kërkon migrimin supabase/migrations/0059_acc_recurring_billing_stamp.sql në Supabase.'

/** The business's images; all empty before the migration. */
export async function fetchBrand(clientId: string): Promise<Brand & { ready: boolean }> {
  const { data, error } = await supabase.from('acc_client_brand').select('logo, stamp, signature').eq('client_id', clientId).maybeSingle()
  if (error) {
    if (NO_MIGRATION.includes(error.code ?? '')) return { logo: null, stamp: null, signature: null, ready: false }
    throw new Error(error.message)
  }
  return { logo: data?.logo ?? null, stamp: data?.stamp ?? null, signature: data?.signature ?? null, ready: true }
}

export const useBrand = (clientId: string) => useQuery({ queryKey: ['client', clientId, 'brand'], queryFn: () => fetchBrand(clientId), staleTime: 5 * 60_000 })

export async function setBrand(clientId: string, kind: BrandKind, dataUrl: string | null): Promise<void> {
  const { error } = await supabase.rpc('acc_set_client_brand', { p_client: clientId, p_kind: kind, p_data: dataUrl ?? '' })
  if (error) {
    if (NO_MIGRATION.includes(error.code ?? '')) throw new Error(MIGRATION_HINT)
    throw new Error(error.message)
  }
}

/**
 * A scanned PNG / JPG made ready for the document: at most 900 px on the long side, the white paper around the
 * stamp or signature cut away, and the white made transparent (PNG) so the stamp can sit over the signature line.
 */
export async function brandImage(file: File, kind: BrandKind): Promise<string> {
  if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error('Zgjidh një foto PNG ose JPG')
  if (file.size > 8 * 1024 * 1024) throw new Error('Fotoja është më e madhe se 8 MB')
  const bmp = await createImageBitmap(file)
  const full = document.createElement('canvas')
  full.width = bmp.width
  full.height = bmp.height
  const fctx = full.getContext('2d', { willReadFrequently: true })!
  fctx.drawImage(bmp, 0, 0)
  bmp.close()
  let box = { x: 0, y: 0, w: full.width, h: full.height }
  if (kind !== 'logo') {
    // near-white → transparent, then crop to what is left (the ink)
    const img = fctx.getImageData(0, 0, full.width, full.height)
    const p = img.data
    let minX = full.width, minY = full.height, maxX = -1, maxY = -1
    for (let y = 0; y < full.height; y++) {
      for (let x = 0; x < full.width; x++) {
        const i = (y * full.width + x) * 4
        const light = Math.min(p[i], p[i + 1], p[i + 2])
        if (p[i + 3] < 16 || light > 235) {
          p[i + 3] = 0
          continue
        }
        if (light > 200) p[i + 3] = Math.round((p[i + 3] * (235 - light)) / 35) // soft edge
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    if (maxX < 0) throw new Error('Në foto nuk u gjet asgjë përveç sfondit të bardhë')
    fctx.putImageData(img, 0, 0)
    const pad = 6
    box = { x: Math.max(0, minX - pad), y: Math.max(0, minY - pad), w: Math.min(full.width, maxX + pad) - Math.max(0, minX - pad), h: Math.min(full.height, maxY + pad) - Math.max(0, minY - pad) }
  }
  for (const side of [900, 700, 500, 360]) {
    const scale = Math.min(1, side / Math.max(box.w, box.h))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(box.w * scale))
    c.height = Math.max(1, Math.round(box.h * scale))
    c.getContext('2d')!.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height)
    const url = kind === 'logo' && file.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png')
    if (url.length <= 650_000) return url
  }
  throw new Error('Fotoja është shumë e madhe edhe pas zvogëlimit')
}
