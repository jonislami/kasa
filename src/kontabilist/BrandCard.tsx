import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Stamp, Trash2, Upload } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import type { Client } from './api'
import { BRAND_LABELS, brandImage, MIGRATION_HINT, setBrand, useBrand, type Brand, type BrandKind } from './brand'
import { StampSignature } from './InvoiceA4'

const KINDS: { kind: BrandKind; hint: string }[] = [
  { kind: 'logo', hint: 'Del në krye të faturës, majtas, para emrit të biznesit.' },
  { kind: 'stamp', hint: 'Vula e skanuar, mirë në sfond të bardhë.' },
  { kind: 'signature', hint: 'Nënshkrimi i personit të autorizuar, me stilolaps të errët.' },
]

/**
 * "Vula dhe nënshkrimi" of one business: the scanned stamp and signature (and the logo) that its sales invoices and
 * leave decisions carry. Uploaded separately, previewed as they will sit on the document, saved together.
 */
export function BrandCard({ client, canEdit }: { client: Client; canEdit: boolean }) {
  const qc = useQueryClient()
  const brand = useBrand(client.id)
  const [draft, setDraft] = useState<Partial<Record<BrandKind, string | null>>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<BrandKind | null>(null)
  const shown: Brand = { logo: null, stamp: null, signature: null, ...brand.data, ...draft }
  const changed = Object.keys(draft) as BrandKind[]

  const save = useMutation({
    mutationFn: async () => {
      for (const k of changed) await setBrand(client.id, k, draft[k] ?? null)
    },
    onSuccess: async () => {
      setDraft({})
      await qc.invalidateQueries({ queryKey: ['client', client.id, 'brand'] })
    },
  })

  const pick = async (kind: BrandKind, file: File) => {
    setError(null)
    setBusy(kind)
    try {
      const url = await brandImage(file, kind)
      setDraft((d) => ({ ...d, [kind]: url }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-600">
          <Stamp className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">Vula dhe nënshkrimi</h2>
          <p className="text-sm text-muted">Logoja del në krye të faturave të shitjes; vula dhe nënshkrimi te faturat (edhe te faturimi masiv) dhe te vendimet e pushimit – në pamje, PDF dhe letër.</p>
        </div>
      </div>

      {brand.data && !brand.data.ready ? (
        <p className="mt-4 rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">{MIGRATION_HINT}</p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {KINDS.map(({ kind, hint }) => (
              <div key={kind} className="flex flex-col rounded-ctl border border-line p-3">
                <div className="text-sm font-semibold">{BRAND_LABELS[kind]}</div>
                <div className="mt-2 flex h-[92px] items-center justify-center rounded-lg bg-[#F7F8FA]">
                  {shown[kind] ? <img src={shown[kind]!} alt={BRAND_LABELS[kind]} className="max-h-[84px] max-w-full object-contain" /> : <span className="text-xs text-muted">{busy === kind ? 'Duke përgatitur…' : 'Pa foto'}</span>}
                </div>
                <p className="mt-2 flex-1 text-xs text-muted">{hint}</p>
                {canEdit && (
                  <div className="mt-2 flex items-center gap-2">
                    <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-field bg-white px-3 text-sm font-semibold hover:bg-[#F7F8FA]">
                      <Upload className="h-4 w-4" /> {shown[kind] ? 'Ndrysho' : 'Ngarko'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void pick(kind, f)
                          e.target.value = ''
                        }}
                      />
                    </label>
                    {shown[kind] && (
                      <button type="button" title={`Hiq ${BRAND_LABELS[kind].toLowerCase()}n`} className="rounded-lg p-2 text-muted hover:bg-[#F7F8FA] hover:text-warn-700" onClick={() => setDraft((d) => ({ ...d, [kind]: null }))}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* how it sits on the document: the issuer's signing place of the invoice */}
          <div className="mt-4">
            <div className="text-xs font-semibold uppercase tracking-[0.06em] text-muted">Si duket në dokument</div>
            <div className="mt-2 rounded-ctl border border-line bg-white p-4 font-[Inter] text-black">
              {/* the head of the invoice */}
              <div className="flex items-start justify-between gap-4 border-b-2 border-brand-600 pb-3">
                <div className="flex min-w-0 items-start gap-3">
                  {shown.logo && <img src={shown.logo} alt="Logoja" className="max-h-[56px] max-w-[110px] shrink-0 object-contain" />}
                  <div className="min-w-0">
                    <div className="text-[14px] font-bold leading-tight">{client.name}</div>
                    <div className="text-[11px] text-[#475467]">{[client.address, client.city].filter(Boolean).join(', ') || 'Adresa'}</div>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-[18px] font-bold uppercase leading-none text-brand-600">Faturë</div>
                  <div className="mt-1 text-[11px] font-semibold">Nr. F-2026-0001</div>
                </div>
              </div>
              <div className="mt-4 max-w-[300px] text-[12px]">
                <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#5F6B7A]">Lëshuesi</div>
                <div className="font-semibold">{client.name}</div>
                <StampSignature brand={shown} height={22} />
                <div className="border-t border-black pt-1 text-[10px] text-[#5F6B7A]">Nënshkrimi dhe vula</div>
              </div>
            </div>
          </div>

          {error && <p className="mt-3 text-sm text-warn-700">{error}</p>}
          {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
          {!canEdit && <p className="mt-3 text-sm text-muted">Vulën dhe nënshkrimin i ndryshon administratori i zyrës ose kontabilisti.</p>}
          {canEdit && changed.length > 0 && (
            <div className="mt-4 flex gap-2">
              <Button loading={save.isPending} disabled={busy !== null} onClick={() => save.mutate()}>
                Ruaj
              </Button>
              <Button variant="secondary" disabled={save.isPending} onClick={() => setDraft({})}>
                Anulo
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  )
}
