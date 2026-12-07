import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera, Download, ExternalLink, FileText, Lock, Pencil, Search, Trash2, Upload, X } from 'lucide-react'
import { Badge, Button, DateInput, Dialog, Input, Select } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { cn } from '@/lib/cn'
import type { Client } from './api'
import { fullName } from './hr'
import type { Employee } from './payroll'
import {
  DailyNotMigrated,
  deleteEmployeeFile,
  EMP_FILE_CATEGORIES,
  FILE_ACCESS,
  fetchEmployeeFiles,
  fetchEmployeePhotos,
  fileUrl,
  saveEmployeeFile,
  setEmployeePhoto,
  uploadEmployeeFile,
  type EmpFileCategory,
  type EmployeeFile,
  type EmployeeFileMeta,
  type FileAccess,
} from './daily'

export type OfficeRole = 'admin' | 'accountant' | 'assistant'
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
const day = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const size = (b: number | null) => (b == null ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`)
/** The access levels a role may give (nobody locks a file away from themselves). */
const accessFor = (role: OfficeRole): FileAccess[] => (role === 'admin' ? ['all', 'accountants', 'admin'] : role === 'accountant' ? ['all', 'accountants'] : ['all'])

/** Links (1 hour) to the photos of a company's employees, by employee id. */
export function usePhotoUrls(clientId: string): Record<string, string> {
  const q = useQuery({
    queryKey: ['client', clientId, 'employee-photos'],
    queryFn: async () => {
      const paths = await fetchEmployeePhotos(clientId)
      const entries = Object.entries(paths)
      if (!entries.length) return {}
      const { data } = await supabase.storage.from('acc-files').createSignedUrls(entries.map(([, p]) => p), 3600)
      const byPath = new Map((data ?? []).map((d) => [d.path, d.signedUrl]))
      return Object.fromEntries(entries.map(([id, p]) => [id, byPath.get(p) ?? '']).filter(([, u]) => u))
    },
    staleTime: 30 * 60_000,
    retry: false,
  })
  return q.data ?? {}
}

export function EmployeeAvatar({ e, url, size: px = 40 }: { e: Pick<Employee, 'first_name' | 'last_name'>; url?: string; size?: number }) {
  const initials = `${e.first_name?.[0] ?? ''}${e.last_name?.[0] ?? ''}`.toUpperCase()
  return url ? (
    <img src={url} alt="" className="shrink-0 rounded-full object-cover" style={{ width: px, height: px }} />
  ) : (
    <div className="flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-600" style={{ width: px, height: px, fontSize: px * 0.38 }}>
      {initials}
    </div>
  )
}

/**
 * Dosja e punonjësit: the photo and the employee's documents (employment contract, annexes, certificates, leave
 * decisions…) by category; each document says who in the office may open it (all / admin and accountants / admin).
 */
export function EmployeeDossierDialog({ client, employee, role, photoUrl, onClose }: { client: Client; employee: Employee | null; role: OfficeRole; photoUrl?: string; onClose: () => void }) {
  const qc = useQueryClient()
  const files = useQuery({ queryKey: ['employee-files', employee?.id], queryFn: () => fetchEmployeeFiles(employee!.id), enabled: Boolean(employee), retry: false })
  const photoRef = useRef<HTMLInputElement>(null)
  const [adding, setAdding] = useState(false)
  const [edit, setEdit] = useState<EmployeeFile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<EmpFileCategory | ''>('')
  const refresh = () => void qc.invalidateQueries({ queryKey: ['employee-files', employee?.id] })
  const photo = useMutation({
    mutationFn: (file: File | null) => setEmployeePhoto(client.id, employee!.id, file),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['client', client.id, 'employee-photos'] }),
  })
  const del = useMutation({ mutationFn: deleteEmployeeFile, onSuccess: refresh })
  if (!employee) return null
  const open = async (f: EmployeeFile, download = false) => {
    setError(null)
    try {
      const url = await fileUrl(f.path, download ? f.file_name : undefined)
      if (download) window.location.href = url
      else window.open(url, '_blank', 'noopener')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  // search: every word in the name, file name, note, category, date (dd.mm.yyyy or yyyy) or access
  const words = fold(q.trim()).split(/\s+/).filter(Boolean)
  const hit = (f: EmployeeFile) => {
    if (cat && f.category !== cat) return false
    if (!words.length) return true
    const text = fold([f.name, f.file_name, f.note, EMP_FILE_CATEGORIES[f.category], f.doc_date && day(f.doc_date), f.doc_date, FILE_ACCESS[f.access]].filter(Boolean).join(' '))
    return words.every((w) => text.includes(w))
  }
  const found = (files.data ?? []).filter(hit)
  const filtering = Boolean(words.length || cat)
  const groups = (Object.keys(EMP_FILE_CATEGORIES) as EmpFileCategory[]).map((c) => [c, found.filter((f) => f.category === c)] as const).filter(([, l]) => l.length)
  const notMigrated = files.error instanceof DailyNotMigrated
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={`Dosja – ${fullName(employee)}`}
        subtitle={[employee.position, employee.personal_no && `Nr. personal ${employee.personal_no}`].filter(Boolean).join(' · ') || undefined}
        width="md:max-w-[820px]"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Mbyll
            </Button>
            {!notMigrated && (
              <Button onClick={() => setAdding(true)}>
                <Upload className="h-4 w-4" /> Ngarko dokument
              </Button>
            )}
          </div>
        }
      >
        {notMigrated ? (
          <p className="rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">{files.error!.message}</p>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="flex items-center gap-4">
              <EmployeeAvatar e={employee} url={photoUrl} size={88} />
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" loading={photo.isPending} onClick={() => photoRef.current?.click()}>
                    <Camera className="h-4 w-4" /> {photoUrl ? 'Ndrysho fotografinë' : 'Shto fotografi'}
                  </Button>
                  {photoUrl && (
                    <Button size="sm" variant="ghost" className="text-warn-700" onClick={() => confirm('Ta heq fotografinë?') && photo.mutate(null)}>
                      Hiqe
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted">JPG ose PNG; ruhet katror, deri 512 px.</p>
              </div>
              <input
                ref={photoRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) photo.mutate(f)
                }}
              />
            </div>

            {(files.data?.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Kërko dokumentin: emri, skedari, data, shënimi…"
                    className="h-11 w-full rounded-ctl border border-field pl-9 pr-9 text-[16px] md:text-sm"
                    autoFocus
                  />
                  {q && (
                    <button type="button" title="Pastro" onClick={() => setQ('')} className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-bg">
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <select value={cat} onChange={(e) => setCat(e.target.value as EmpFileCategory | '')} className="h-11 rounded-ctl border border-field bg-white px-3 text-[16px] md:text-sm">
                  <option value="">Të gjitha kategoritë</option>
                  {(Object.keys(EMP_FILE_CATEGORIES) as EmpFileCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {EMP_FILE_CATEGORIES[c]} ({(files.data ?? []).filter((f) => f.category === c).length})
                    </option>
                  ))}
                </select>
                {filtering && (
                  <span className="text-sm text-muted">
                    {found.length} nga {files.data?.length}
                  </span>
                )}
              </div>
            )}
            {files.isLoading ? (
              <p className="py-6 text-center text-muted">Duke ngarkuar…</p>
            ) : filtering && !found.length ? (
              <p className="rounded-card border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Asnjë dokument për këtë kërkim.{' '}
                <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => (setQ(''), setCat(''))}>
                  Pastro kërkimin
                </button>
              </p>
            ) : !groups.length ? (
              <p className="rounded-card border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
                Dosja është bosh. Ngarko kontratën e punës, anekset, certifikatat, vendimet e pushimit…
              </p>
            ) : (
              groups.map(([c, l]) => (
                <section key={c}>
                  <h3 className="mb-1.5 flex items-center justify-between text-sm font-semibold">
                    {EMP_FILE_CATEGORIES[c]} <span className="font-normal text-muted">{l.length}</span>
                  </h3>
                  <ul className="divide-y divide-line rounded-card border border-line">
                    {l.map((f) => (
                      <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                        <button type="button" onClick={() => void open(f)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <FileText className="h-5 w-5 shrink-0 text-muted" />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-brand-600 hover:underline">{f.name}</div>
                            <div className="truncate text-xs text-muted">{[f.doc_date && day(f.doc_date), f.file_name, size(f.size_bytes), f.note].filter(Boolean).join(' · ')}</div>
                          </div>
                        </button>
                        {f.access !== 'all' && (
                          <Badge tone="neutral">
                            <Lock className="mr-1 inline h-3 w-3" />
                            {f.access === 'admin' ? 'Vetëm admini' : 'Admini + kontabilistët'}
                          </Badge>
                        )}
                        <div className="flex gap-1">
                          <button type="button" title="Hape" onClick={() => void open(f)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink">
                            <ExternalLink className="h-4 w-4" />
                          </button>
                          <button type="button" title="Shkarko" onClick={() => void open(f, true)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink">
                            <Download className="h-4 w-4" />
                          </button>
                          <button type="button" title="Ndrysho" onClick={() => setEdit(f)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-bg hover:text-ink">
                            <Pencil className="h-4 w-4" />
                          </button>
                          {role !== 'assistant' && (
                            <button type="button" title="Fshi" onClick={() => confirm(`Ta fshij "${f.name}"? Skedari nuk kthehet.`) && del.mutate(f.id)} className="flex h-9 w-9 items-center justify-center rounded-ctl text-muted hover:bg-warn-100 hover:text-warn-700">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
            {(error || photo.error || del.error || (files.error && !notMigrated)) && (
              <p className="text-sm text-warn-700">{error ?? ((photo.error ?? del.error ?? files.error) as Error).message}</p>
            )}
          </div>
        )}
      </Dialog>
      <FileDialog client={client} employee={employee} role={role} open={adding || Boolean(edit)} value={edit} onClose={() => (setAdding(false), setEdit(null))} onSaved={refresh} />
    </>
  )
}

function FileDialog({
  client,
  employee,
  role,
  open,
  value,
  onClose,
  onSaved,
}: {
  client: Client
  employee: Employee
  role: OfficeRole
  open: boolean
  value: EmployeeFile | null
  onClose: () => void
  onSaved: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [m, setM] = useState<EmployeeFileMeta>({ category: 'contract', name: '', doc_date: null, access: 'all', note: null })
  const [prev, setPrev] = useState<string | null>(null)
  const key = open ? (value?.id ?? 'new') : null
  if (key !== prev) {
    setPrev(key)
    setFile(null)
    setM(value ? { category: value.category, name: value.name, doc_date: value.doc_date, access: value.access, note: value.note } : { category: 'contract', name: '', doc_date: null, access: role === 'assistant' ? 'all' : 'accountants', note: null })
  }
  const save = useMutation({
    mutationFn: async () => {
      if (value) await saveEmployeeFile(value.id, m)
      else await uploadEmployeeFile(client.id, employee.id, file!, m)
    },
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const levels = accessFor(role)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={value ? 'Ndrysho dokumentin' : `Dokument i ri – ${fullName(employee)}`}
      width="md:max-w-[560px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!m.name.trim() || (!value && !file)} onClick={() => save.mutate()}>
            {value ? 'Ruaj' : 'Ngarko'}
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        {!value && (
          <label className={cn('flex cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed border-field px-4 py-5 text-sm md:col-span-2', file && 'border-brand-600 bg-brand-100/40')}>
            <Upload className="h-5 w-5 text-muted" />
            <span className="font-medium">{file ? file.name : 'Zgjidh skedarin (PDF, foto, Word)'}</span>
            {file && <span className="text-xs text-muted">{size(file.size)}</span>}
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                setFile(f)
                if (f && !m.name.trim()) setM({ ...m, name: f.name.replace(/\.[^.]+$/, '') })
              }}
            />
          </label>
        )}
        <Select label="Kategoria" value={m.category} onChange={(e) => setM({ ...m, category: e.target.value as EmpFileCategory })} options={(Object.keys(EMP_FILE_CATEGORIES) as EmpFileCategory[]).map((c) => ({ value: c, label: EMP_FILE_CATEGORIES[c] }))} />
        <DateInput label="Data e dokumentit" value={m.doc_date ?? ''} onChange={(e) => setM({ ...m, doc_date: e.target.value || null })} />
        <div className="md:col-span-2">
          <Input label="Emri" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} placeholder="Kontrata e punës 2026" />
        </div>
        <div className="md:col-span-2">
          <Select
            label="Kush e hap"
            value={m.access}
            onChange={(e) => setM({ ...m, access: e.target.value as FileAccess })}
            options={levels.map((a) => ({ value: a, label: FILE_ACCESS[a] }))}
          />
        </div>
        <div className="md:col-span-2">
          <Input label="Shënim" value={m.note ?? ''} onChange={(e) => setM({ ...m, note: e.target.value || null })} />
        </div>
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}
