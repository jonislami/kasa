import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, ExternalLink, FileText, FolderOpen, Pencil, Search, Trash2, Upload } from 'lucide-react'
import { Badge, Button, Card, Dialog, EmptyState, Input, Select } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import type { Client } from './api'
import {
  COMPANY_DOC_CATEGORIES,
  COMPANY_DOCS_MIGRATION,
  companyDocUrl,
  daysToExpiry,
  deleteCompanyDoc,
  fetchCompanyDocs,
  matchesDoc,
  saveCompanyDoc,
  uploadCompanyDoc,
  type CompanyDoc,
  type CompanyDocCategory,
  type CompanyDocMeta,
} from './companyDocs'
import { useCan } from './perms'

const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const size = (b: number | null) => (b == null ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`)

function Expiry({ d, today }: { d: CompanyDoc; today: string }) {
  const left = daysToExpiry(d.expires_on, today)
  if (left == null) return <span className="text-xs text-muted">Pa afat</span>
  if (left < 0) return <Badge tone="warn">Ka skaduar më {day(d.expires_on!)}</Badge>
  if (left <= 30) return <Badge tone="amber">Skadon për {left} ditë · {day(d.expires_on!)}</Badge>
  return <span className="text-xs text-muted">Vlen deri më {day(d.expires_on!)}</span>
}

/**
 * "Dokumentet e kompanisë": the archive of one company – vehicle registrations, contracts, business certificates,
 * insurance policies… Search by name, plate or number; open, download; expiry dates in view.
 */
export function CompanyDocsTab({ client, canDelete }: { client: Client; canDelete: boolean }) {
  const canEdit = useCan()('docs.edit', 'contracts.edit')
  const qc = useQueryClient()
  const today = kosovoDateISO()
  const docs = useQuery({ queryKey: ['client', client.id, 'company-docs'], queryFn: () => fetchCompanyDocs(client.id) })
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<CompanyDocCategory | ''>('')
  const [edit, setEdit] = useState<CompanyDoc | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['client', client.id, 'company-docs'] })
  const del = useMutation({ mutationFn: deleteCompanyDoc, onSuccess: refresh })

  const list = useMemo(() => (docs.data ?? []).filter((d) => (!category || d.category === category) && matchesDoc(d, q)), [docs.data, category, q])
  const expiring = (docs.data ?? []).filter((d) => {
    const left = daysToExpiry(d.expires_on, today)
    return left != null && left <= 30
  })
  const open = async (d: CompanyDoc, download = false) => {
    setError(null)
    try {
      const url = await companyDocUrl(d, download)
      if (download) window.location.href = url
      else window.open(url, '_blank', 'noopener')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if ((docs.error as Error | null)?.message === COMPANY_DOCS_MIGRATION) return <Card className="p-5 text-sm text-amber-700">{COMPANY_DOCS_MIGRATION}</Card>

  // grouped by category, in the order of the categories
  const groups = (Object.keys(COMPANY_DOC_CATEGORIES) as CompanyDocCategory[]).map((c) => [c, list.filter((d) => d.category === c)] as const).filter(([, l]) => l.length)

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Kërko emrin, targën, numrin e policës ose kontratës…"
              className="h-[46px] w-full rounded-ctl border border-field bg-white pl-10 pr-3 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
          </div>
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value as CompanyDocCategory | '')}
            options={[{ value: '', label: 'Të gjitha kategoritë' }, ...(Object.keys(COMPANY_DOC_CATEGORIES) as CompanyDocCategory[]).map((c) => ({ value: c, label: COMPANY_DOC_CATEGORIES[c].label }))]}
          />
          <Button className={canEdit ? undefined : 'hidden'} onClick={() => setEdit('new')}>
            <Upload className="h-4 w-4" /> Ngarko dokument
          </Button>
        </div>
        {expiring.length > 0 && (
          <p className="mt-3 rounded-ctl bg-amber-100 px-4 py-2.5 text-sm text-amber-700">
            {expiring.length === 1 ? '1 dokument ka skaduar ose skadon' : `${expiring.length} dokumente kanë skaduar ose skadojnë`} brenda 30 ditëve: {expiring.map((d) => d.name).join(', ')}.
          </p>
        )}
        {(error || del.error) && <p className="mt-3 text-sm text-warn-700">{error ?? (del.error as Error).message}</p>}
      </Card>

      {docs.isLoading ? (
        <p className="py-10 text-center text-muted">Duke ngarkuar…</p>
      ) : docs.error ? (
        <Card className="p-5 text-sm text-warn-700">{(docs.error as Error).message}</Card>
      ) : !groups.length ? (
        <Card>
          <EmptyState
            icon={<FolderOpen className="h-6 w-6" />}
            title={docs.data?.length ? 'Asnjë dokument për këtë kërkim' : 'Asnjë dokument i kompanisë'}
            text={docs.data?.length ? 'Provo emrin, targën ose numrin pa hapësira.' : 'Ngarko librezat e veturave, kontratat, certifikatën e biznesit, policat e sigurimit…'}
          />
        </Card>
      ) : (
        groups.map(([c, l]) => (
          <Card key={c} className="overflow-hidden">
            <div className="flex items-center justify-between bg-[#F6F8FB] px-5 py-2.5 text-sm font-semibold">
              <span>{COMPANY_DOC_CATEGORIES[c].label}</span>
              <span className="text-muted">{l.length}</span>
            </div>
            <ul className="divide-y divide-line">
              {l.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <button type="button" onClick={() => void open(d)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-ctl bg-bg text-muted">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-brand-600 hover:underline">{d.name}</div>
                      <div className="truncate text-xs text-muted">
                        {[d.reference && `${COMPANY_DOC_CATEGORIES[d.category].reference}: ${d.reference}`, d.issued_on && `lëshuar ${day(d.issued_on)}`, d.file_name, size(d.size_bytes), d.note].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  </button>
                  <Expiry d={d} today={today} />
                  <div className="flex gap-1">
                    <button type="button" title="Hape" onClick={() => void open(d)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink">
                      <ExternalLink className="h-4 w-4" />
                    </button>
                    <button type="button" title="Shkarko" onClick={() => void open(d, true)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink">
                      <Download className="h-4 w-4" />
                    </button>
                    <button type="button" title="Ndrysho të dhënat" onClick={() => setEdit(d)} className={`${canEdit ? '' : 'hidden '}flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink`}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    {canDelete && canEdit && (
                      <button
                        type="button"
                        title="Fshi"
                        onClick={() => confirm(`Ta fshij "${d.name}"? Skedari nuk kthehet.`) && del.mutate(d.id)}
                        className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        ))
      )}

      <DocDialog client={client} value={edit} onClose={() => setEdit(null)} onSaved={refresh} />
    </div>
  )
}

const EMPTY: CompanyDocMeta = { name: '', category: 'other', reference: null, issued_on: null, expires_on: null, note: null }

/** Upload a document (new) or change its details (existing). */
function DocDialog({ client, value, onClose, onSaved }: { client: Client; value: CompanyDoc | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const isNew = value === 'new'
  const [file, setFile] = useState<File | null>(null)
  const [m, setM] = useState<CompanyDocMeta>(EMPTY)
  const [forValue, setForValue] = useState<CompanyDoc | 'new' | null>(null)
  if (value !== forValue) {
    setForValue(value)
    setFile(null)
    setM(value && value !== 'new' ? { name: value.name, category: value.category, reference: value.reference, issued_on: value.issued_on, expires_on: value.expires_on, note: value.note } : EMPTY)
  }
  const save = useMutation({
    mutationFn: () => (isNew ? uploadCompanyDoc(client.id, file!, { ...m, name: m.name.trim() }) : saveCompanyDoc((value as CompanyDoc).id, { ...m, name: m.name.trim() })),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const cat = COMPANY_DOC_CATEGORIES[m.category]
  const badDates = Boolean(m.issued_on && m.expires_on && m.expires_on < m.issued_on)

  return (
    <Dialog
      open={value !== null}
      onClose={onClose}
      title={isNew ? 'Ngarko dokument të kompanisë' : 'Të dhënat e dokumentit'}
      subtitle={client.name}
      width="md:max-w-[620px]"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {save.error && <span className="mr-auto text-sm text-warn-700">{(save.error as Error).message}</span>}
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!m.name.trim() || (isNew && !file) || badDates} onClick={() => save.mutate()}>
            {isNew ? 'Ngarko' : 'Ruaj'}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {isNew && (
          <label className={cn('flex min-h-[86px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-field bg-[#F9FAFB] px-4 text-center hover:border-brand-600 sm:col-span-2')}>
            <Upload className="h-6 w-6 text-brand-600" />
            <span className="font-semibold">{file ? file.name : 'Zgjidh skedarin (PDF, foto, Word, Excel)'}</span>
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                setFile(f)
                if (f && !m.name.trim()) setM((x) => ({ ...x, name: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ') }))
                e.target.value = ''
              }}
            />
          </label>
        )}
        <div className="sm:col-span-2">
          <Input label="Emri i dokumentit" value={m.name} placeholder="p.sh. Libreza – VW Golf" onChange={(e) => setM({ ...m, name: e.target.value })} />
        </div>
        <Select label="Kategoria" value={m.category} onChange={(e) => setM({ ...m, category: e.target.value as CompanyDocCategory })} options={(Object.keys(COMPANY_DOC_CATEGORIES) as CompanyDocCategory[]).map((c) => ({ value: c, label: COMPANY_DOC_CATEGORIES[c].label }))} />
        <Input label={cat.reference} value={m.reference ?? ''} placeholder={m.category === 'vehicle' ? 'p.sh. 01-123-AB' : ''} onChange={(e) => setM({ ...m, reference: m.category === 'vehicle' ? e.target.value.toUpperCase() : e.target.value })} />
        <Input label="Data e lëshimit" type="date" value={m.issued_on ?? ''} onChange={(e) => setM({ ...m, issued_on: e.target.value || null })} />
        <Input label="Data e skadimit (kur ka afat)" type="date" value={m.expires_on ?? ''} error={badDates ? 'Para datës së lëshimit' : null} onChange={(e) => setM({ ...m, expires_on: e.target.value || null })} />
        <div className="sm:col-span-2">
          <Input label="Shënim" value={m.note ?? ''} onChange={(e) => setM({ ...m, note: e.target.value || null })} />
        </div>
      </div>
    </Dialog>
  )
}
