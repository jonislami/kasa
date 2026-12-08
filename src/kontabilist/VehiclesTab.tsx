import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Car, Gauge, Pencil, Plus, Search, Trash2, Wrench } from 'lucide-react'
import { Badge, Button, Card, DateInput, DecimalInput, Dialog, EmptyState, Input, Select } from '@/components/ui'
import { kosovoDateISO } from '@/lib/clock'
import { cn } from '@/lib/cn'
import { formatEUR } from '@/lib/money'
import type { Client } from './api'
import {
  DailyNotMigrated,
  DEADLINE_LABEL,
  deleteVehicle,
  deleteVehicleService,
  fetchVehicles,
  fetchVehicleServices,
  FUELS,
  saveVehicle,
  saveVehicleService,
  SERVICE_KINDS,
  vehicleDeadlines,
  type Fuel,
  type ServiceInput,
  type ServiceKind,
  type Vehicle,
  type VehicleInput,
} from './daily'
import { fetchCompanyDocs, companyDocUrl } from './companyDocs'
import { useCan } from './perms'

const day = (iso: string | null) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '—')
const km = (v: number | null) => (v == null ? '—' : `${new Intl.NumberFormat('de-DE').format(v)} km`)
const plateKey = (s: string) => s.replace(/[^0-9a-z]/gi, '').toUpperCase()

function DeadlineBadge({ what, left, due, km_left }: { what: keyof typeof DEADLINE_LABEL; left: number; due: string | null; km_left?: number }) {
  const label = DEADLINE_LABEL[what]
  if (what === 'service_km') return <Badge tone={(km_left ?? 0) <= 0 ? 'warn' : 'amber'}>{label}: {(km_left ?? 0) <= 0 ? `kaloi ${km(-(km_left ?? 0))}` : `edhe ${km(km_left ?? 0)}`}</Badge>
  if (left < 0) return <Badge tone="warn">{label} skadoi më {day(due)}</Badge>
  return <Badge tone="amber">{label} {left === 0 ? 'skadon sot' : `për ${left} ditë`} · {day(due)}</Badge>
}

/**
 * Automjetet e kompanisë: one card per vehicle – plate, make, model, odometer, registration, insurance, technical
 * inspection, the service history and the next service by date or km; deadlines within 30 days are shown on top.
 */
export function VehiclesTab({ client, canDelete }: { client: Client; canDelete: boolean }) {
  const canEdit = useCan()('vehicles.edit')
  const qc = useQueryClient()
  const today = kosovoDateISO()
  const list = useQuery({ queryKey: ['client', client.id, 'vehicles'], queryFn: () => fetchVehicles(client.id) })
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<Vehicle | 'new' | null>(null)
  const [card, setCard] = useState<Vehicle | null>(null)
  const refresh = () => void qc.invalidateQueries({ queryKey: ['client', client.id, 'vehicles'] })

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (list.data ?? []).filter((v) => !s || [v.plate, v.make, v.model, v.driver, v.vin].some((x) => x?.toLowerCase().includes(s)) || plateKey(v.plate).includes(plateKey(s)))
  }, [list.data, q])
  const alerts = (list.data ?? []).flatMap((v) => vehicleDeadlines(v, today).map((a) => ({ v, ...a })))

  if (list.error instanceof DailyNotMigrated) return <Card className="p-5 text-sm text-amber-700">{list.error.message}</Card>

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Kërko targën, markën, shoferin…"
              className="h-[46px] w-full rounded-ctl border border-field bg-white pl-10 pr-3 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
          </div>
          <Button className={canEdit ? undefined : 'hidden'} onClick={() => setEdit('new')}>
            <Plus className="h-4 w-4" /> Automjet i ri
          </Button>
        </div>
        {alerts.length > 0 && (
          <div className="mt-3 rounded-ctl bg-amber-100 px-4 py-3 text-sm text-amber-700">
            <div className="mb-1.5 flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4" /> Afate që afrohen (30 ditë) ose kanë kaluar
            </div>
            <ul className="flex flex-col gap-1">
              {alerts.map((a, i) => (
                <li key={i}>
                  <button type="button" className="text-left hover:underline" onClick={() => setCard(a.v)}>
                    <b>{a.v.plate}</b> {[a.v.make, a.v.model].filter(Boolean).join(' ')} –{' '}
                    {a.what === 'service_km'
                      ? `servisi pas ${km(a.v.next_service_km)} (${(a.km_left ?? 0) <= 0 ? 'ka kaluar' : `edhe ${km(a.km_left ?? 0)}`})`
                      : `${DEADLINE_LABEL[a.what].toLowerCase()} ${a.left < 0 ? 'ka skaduar më' : 'më'} ${day(a.due)}`}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {list.isLoading ? (
        <p className="py-10 text-center text-muted">Duke ngarkuar…</p>
      ) : list.error ? (
        <Card className="p-5 text-sm text-warn-700">{(list.error as Error).message}</Card>
      ) : !shown.length ? (
        <Card>
          <EmptyState
            icon={<Car className="h-6 w-6" />}
            title={list.data?.length ? 'Asnjë automjet me këtë kërkim' : 'Asnjë automjet ende'}
            text="Regjistro veturat dhe kamionët e kompanisë: targa, kilometrazhi, regjistrimi, sigurimi, kontrolli teknik dhe serviset."
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((v) => {
            const due = vehicleDeadlines(v, today)
            return (
              <Card key={v.id} className={cn('flex flex-col gap-3 p-4', !v.active && 'opacity-60')}>
                <button type="button" onClick={() => setCard(v)} className="flex items-start gap-3 text-left">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ctl bg-brand-100 text-brand-600">
                    <Car className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[17px] font-bold tracking-wide">{v.plate}</div>
                    <div className="truncate text-sm text-muted">
                      {[v.make, v.model, v.year].filter(Boolean).join(' ') || '—'}
                      {!v.active && ' · jo aktiv'}
                    </div>
                  </div>
                  <div className="text-right text-sm tabular-nums">
                    <Gauge className="ml-auto h-4 w-4 text-muted" />
                    {km(v.odometer)}
                  </div>
                </button>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-muted">Regjistrimi</div>
                    <div className="font-medium">{day(v.registration_expires)}</div>
                  </div>
                  <div>
                    <div className="text-muted">Sigurimi</div>
                    <div className="font-medium">{day(v.insurance_expires)}</div>
                  </div>
                  <div>
                    <div className="text-muted">Kontrolli teknik</div>
                    <div className="font-medium">{day(v.inspection_expires)}</div>
                  </div>
                </div>
                <div className="text-xs text-muted">
                  Servisi i ardhshëm: {[v.next_service_date && day(v.next_service_date), v.next_service_km != null && km(v.next_service_km)].filter(Boolean).join(' ose ') || '—'}
                </div>
                {due.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {due.map((a, i) => (
                      <DeadlineBadge key={i} {...a} />
                    ))}
                  </div>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <VehicleDialog client={client} value={edit} onClose={() => setEdit(null)} onSaved={refresh} />
      <VehicleCard
        client={client}
        vehicle={card ? (list.data ?? []).find((v) => v.id === card.id) ?? card : null}
        canDelete={canDelete && canEdit}
        canEdit={canEdit}
        onClose={() => setCard(null)}
        onEdit={(v) => setEdit(v)}
        onChanged={refresh}
      />
    </div>
  )
}

const EMPTY: VehicleInput = {
  plate: '',
  make: null,
  model: null,
  year: null,
  vin: null,
  fuel: null,
  driver: null,
  odometer: null,
  registration_expires: null,
  insurance_expires: null,
  insurance_company: null,
  inspection_expires: null,
  next_service_date: null,
  next_service_km: null,
  note: null,
  active: true,
}

function VehicleDialog({ client, value, onClose, onSaved }: { client: Client; value: Vehicle | 'new' | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<VehicleInput>(EMPTY)
  useEffect(() => {
    if (!value) return
    if (value === 'new') setF(EMPTY)
    else {
      const { client_id: _c, odometer_date: _d, ...rest } = value
      setF(rest)
    }
  }, [value])
  const save = useMutation({
    mutationFn: () => saveVehicle(client.id, f),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  const t = (k: keyof VehicleInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value || null })
  return (
    <Dialog
      open={Boolean(value)}
      onClose={onClose}
      title={value === 'new' ? 'Automjet i ri' : `Automjeti ${f.plate}`}
      width="md:max-w-[720px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!f.plate.trim()} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-3">
        <Input label="Targa" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value.toUpperCase() })} placeholder="01-123-AB" />
        <Input label="Marka" value={f.make ?? ''} onChange={t('make')} placeholder="Volkswagen" />
        <Input label="Modeli" value={f.model ?? ''} onChange={t('model')} placeholder="Golf" />
        <DecimalInput label="Viti" decimals={0} allowNegative={false} value={f.year} onValue={(v, empty) => setF({ ...f, year: empty ? null : Math.round(v) })} />
        <Select label="Karburanti" value={f.fuel ?? ''} onChange={(e) => setF({ ...f, fuel: (e.target.value || null) as Fuel | null })} options={[{ value: '', label: '—' }, ...(Object.keys(FUELS) as Fuel[]).map((k) => ({ value: k, label: FUELS[k] }))]} />
        <Input label="Nr. i shasisë (VIN)" value={f.vin ?? ''} onChange={t('vin')} />
        <DecimalInput label="Kilometrazhi" decimals={0} allowNegative={false} value={f.odometer} onValue={(v, empty) => setF({ ...f, odometer: empty ? null : Math.round(v) })} />
        <Input label="Shoferi / përgjegjësi" value={f.driver ?? ''} onChange={t('driver')} />
        <div className="hidden md:block" />
        <DateInput label="Regjistrimi skadon" value={f.registration_expires ?? ''} onChange={t('registration_expires')} />
        <DateInput label="Sigurimi skadon" value={f.insurance_expires ?? ''} onChange={t('insurance_expires')} />
        <Input label="Kompania e sigurimit" value={f.insurance_company ?? ''} onChange={t('insurance_company')} />
        <DateInput label="Kontrolli teknik skadon" value={f.inspection_expires ?? ''} onChange={t('inspection_expires')} />
        <DateInput label="Servisi i ardhshëm (data)" value={f.next_service_date ?? ''} onChange={t('next_service_date')} />
        <DecimalInput label="Servisi i ardhshëm (km)" decimals={0} allowNegative={false} value={f.next_service_km} onValue={(v, empty) => setF({ ...f, next_service_km: empty ? null : Math.round(v) })} />
        <div className="md:col-span-3">
          <Input label="Shënim" value={f.note ?? ''} onChange={t('note')} />
        </div>
        {value !== 'new' && (
          <label className="flex items-center gap-2 text-sm md:col-span-3">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Aktiv (i pashitur, në përdorim)
          </label>
        )}
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}

/** The card of one vehicle: details, deadlines, documents with its plate, service history. */
function VehicleCard({
  client,
  vehicle,
  canDelete,
  canEdit = true,
  onClose,
  onEdit,
  onChanged,
}: {
  client: Client
  vehicle: Vehicle | null
  canDelete: boolean
  canEdit?: boolean
  onClose: () => void
  onEdit: (v: Vehicle) => void
  onChanged: () => void
}) {
  const qc = useQueryClient()
  const today = kosovoDateISO()
  const services = useQuery({ queryKey: ['vehicle-services', vehicle?.id], queryFn: () => fetchVehicleServices(vehicle!.id), enabled: Boolean(vehicle) })
  const docs = useQuery({ queryKey: ['client', client.id, 'company-docs'], queryFn: () => fetchCompanyDocs(client.id), enabled: Boolean(vehicle), retry: false })
  const [svc, setSvc] = useState<ServiceInput | null>(null)
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['vehicle-services', vehicle?.id] })
    onChanged()
  }
  const delSvc = useMutation({ mutationFn: deleteVehicleService, onSuccess: refresh })
  const del = useMutation({
    mutationFn: () => deleteVehicle(vehicle!.id),
    onSuccess: () => {
      onChanged()
      onClose()
    },
  })
  if (!vehicle) return null
  const v = vehicle
  const due = vehicleDeadlines(v, today)
  // the company's documents with this plate (libreza, polica…)
  const plateDocs = (docs.data ?? []).filter((d) => d.reference && plateKey(d.reference).includes(plateKey(v.plate)))
  const spent = (services.data ?? []).reduce((a, s) => a + (s.cost ?? 0), 0)
  const row = (l: string, r: React.ReactNode) => (
    <div className="flex justify-between gap-3 border-b border-line py-1.5 text-sm last:border-0">
      <span className="text-muted">{l}</span>
      <span className="text-right font-medium">{r}</span>
    </div>
  )
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={`${v.plate} · ${[v.make, v.model].filter(Boolean).join(' ') || 'Automjeti'}`}
        subtitle={[v.year, v.fuel && FUELS[v.fuel], v.driver].filter(Boolean).join(' · ') || undefined}
        width="md:max-w-[880px]"
        footer={
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              {canDelete && (
                <Button variant="ghost" className="text-warn-700" loading={del.isPending} onClick={() => confirm(`Ta fshij automjetin ${v.plate} me gjithë historikun e serviseve?`) && del.mutate()}>
                  <Trash2 className="h-4 w-4" /> Fshi
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" className={canEdit ? undefined : 'hidden'} onClick={() => onEdit(v)}>
                <Pencil className="h-4 w-4" /> Ndrysho
              </Button>
              <Button className={canEdit ? undefined : 'hidden'} onClick={() => setSvc({ vehicle_id: v.id, service_date: today, kind: 'service', odometer: v.odometer, description: '', workshop: null, cost: null })}>
                <Wrench className="h-4 w-4" /> Shto servis
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          {due.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {due.map((a, i) => (
                <DeadlineBadge key={i} {...a} />
              ))}
            </div>
          )}
          <div className="grid gap-x-8 md:grid-cols-2">
            <div>
              {row('Kilometrazhi', `${km(v.odometer)}${v.odometer_date ? ` (${day(v.odometer_date)})` : ''}`)}
              {row('Nr. i shasisë', v.vin ?? '—')}
              {row('Shoferi', v.driver ?? '—')}
              {row('Servisi i ardhshëm', [v.next_service_date && day(v.next_service_date), v.next_service_km != null && km(v.next_service_km)].filter(Boolean).join(' ose ') || '—')}
            </div>
            <div>
              {row('Regjistrimi skadon', day(v.registration_expires))}
              {row('Sigurimi skadon', `${day(v.insurance_expires)}${v.insurance_company ? ` · ${v.insurance_company}` : ''}`)}
              {row('Kontrolli teknik skadon', day(v.inspection_expires))}
              {row('Shpenzimet e serviseve', formatEUR(spent))}
            </div>
          </div>
          {v.note && <p className="text-sm text-muted">{v.note}</p>}

          {plateDocs.length > 0 && (
            <section>
              <h3 className="mb-2 font-semibold">Dokumentet (libreza, polica…)</h3>
              <ul className="flex flex-wrap gap-2">
                {plateDocs.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => void companyDocUrl(d).then((u) => window.open(u, '_blank', 'noopener'))}
                      className="rounded-full border border-line px-3 py-1.5 text-sm text-brand-600 hover:bg-bg"
                    >
                      {d.name}
                      {d.expires_on && <span className="text-muted"> · {day(d.expires_on)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="mb-2 font-semibold">Historiku i serviseve</h3>
            {services.isLoading ? (
              <p className="text-sm text-muted">Duke ngarkuar…</p>
            ) : !services.data?.length ? (
              <p className="text-sm text-muted">Asnjë servis i regjistruar. Me “Shto servis” shënohet çfarë u bë, kilometrazhi dhe kostoja; aty caktohet edhe servisi i ardhshëm.</p>
            ) : (
              <div className="overflow-x-auto rounded-card border border-line">
                <table className="w-full min-w-[620px] text-sm">
                  <thead className="bg-[#F9FAFB] text-left text-muted">
                    <tr>
                      <th className="px-3 py-2">Data</th>
                      <th className="px-2">Lloji</th>
                      <th className="px-2">Çfarë u bë</th>
                      <th className="px-2 text-right">Km</th>
                      <th className="px-2 text-right">Kostoja</th>
                      <th className="w-[80px]" />
                    </tr>
                  </thead>
                  <tbody>
                    {services.data.map((s) => (
                      <tr key={s.id} className="border-t border-line">
                        <td className="px-3 py-2 tabular-nums">{day(s.service_date)}</td>
                        <td className="px-2">{SERVICE_KINDS[s.kind]}</td>
                        <td className="px-2">
                          {s.description}
                          {s.workshop && <div className="text-xs text-muted">{s.workshop}</div>}
                        </td>
                        <td className="px-2 text-right tabular-nums">{s.odometer != null ? new Intl.NumberFormat('de-DE').format(s.odometer) : ''}</td>
                        <td className="px-2 text-right tabular-nums">{s.cost != null ? formatEUR(s.cost) : ''}</td>
                        <td className="px-2 text-right">
                          <button type="button" aria-label="Ndrysho" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-bg" onClick={() => setSvc({ ...s })}>
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button type="button" aria-label="Fshi" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-warn-100 hover:text-warn-700" onClick={() => confirm('Ta fshij këtë servis?') && delSvc.mutate(s.id)}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {(del.error || delSvc.error) && <p className="text-sm text-warn-700">{((del.error ?? delSvc.error) as Error).message}</p>}
        </div>
      </Dialog>
      <ServiceDialog value={svc} vehicle={v} onClose={() => setSvc(null)} onSaved={refresh} />
    </>
  )
}

function ServiceDialog({ value, vehicle, onClose, onSaved }: { value: ServiceInput | null; vehicle: Vehicle; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<ServiceInput | null>(value)
  const [next, setNext] = useState<{ date: string; km: number | null; set: boolean }>({ date: '', km: null, set: false })
  useEffect(() => {
    setF(value)
    setNext({ date: vehicle.next_service_date ?? '', km: vehicle.next_service_km, set: Boolean(value && !value.id && value.kind === 'service') })
  }, [value, vehicle.next_service_date, vehicle.next_service_km])
  const save = useMutation({
    mutationFn: () =>
      saveVehicleService({
        ...f!,
        ...(next.set && f!.kind !== 'inspection' && f!.kind !== 'registration' && f!.kind !== 'insurance' ? { next_service_date: next.date || null, next_service_km: next.km } : {}),
      }),
    onSuccess: () => {
      onSaved()
      onClose()
    },
  })
  if (!f) return null
  const renews = f.kind === 'inspection' || f.kind === 'registration' || f.kind === 'insurance'
  return (
    <Dialog
      open
      onClose={onClose}
      title={f.id ? 'Ndrysho servisin' : `Servis – ${vehicle.plate}`}
      width="md:max-w-[640px]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Anulo
          </Button>
          <Button loading={save.isPending} disabled={!f.description.trim()} onClick={() => save.mutate()}>
            Ruaj
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        <DateInput label="Data" value={f.service_date} onChange={(e) => setF({ ...f, service_date: e.target.value })} />
        <Select label="Lloji" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ServiceKind })} options={(Object.keys(SERVICE_KINDS) as ServiceKind[]).map((k) => ({ value: k, label: SERVICE_KINDS[k] }))} />
        <div className="md:col-span-2">
          <Input label="Çfarë u bë" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Ndërrimi i vajit dhe filtrave" />
        </div>
        <DecimalInput label="Kilometrazhi" decimals={0} allowNegative={false} value={f.odometer} onValue={(v, empty) => setF({ ...f, odometer: empty ? null : Math.round(v) })} />
        <DecimalInput label="Kostoja (€)" decimals={2} allowNegative={false} value={f.cost} onValue={(v, empty) => setF({ ...f, cost: empty ? null : v })} />
        <div className="md:col-span-2">
          <Input label="Servisi / punëtoria" value={f.workshop ?? ''} onChange={(e) => setF({ ...f, workshop: e.target.value || null })} />
        </div>
        {renews ? (
          <div className="md:col-span-2">
            <DateInput
              label={`${SERVICE_KINDS[f.kind]} vlen deri më`}
              value={f.valid_until ?? ''}
              onChange={(e) => setF({ ...f, valid_until: e.target.value || null })}
              hint="Data e re e skadimit shënohet te automjeti."
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-card border border-line p-3 md:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={next.set} onChange={(e) => setNext({ ...next, set: e.target.checked })} /> Cakto servisin e ardhshëm
            </label>
            {next.set && (
              <div className="grid gap-3 md:grid-cols-2">
                <DateInput label="Data" value={next.date} onChange={(e) => setNext({ ...next, date: e.target.value })} />
                <DecimalInput
                  label="ose në kilometrazhin"
                  decimals={0}
                  allowNegative={false}
                  value={next.km}
                  onValue={(v, empty) => setNext({ ...next, km: empty ? null : Math.round(v) })}
                  hint={f.odometer ? `p.sh. ${new Intl.NumberFormat('de-DE').format(f.odometer + 15000)} km` : undefined}
                />
              </div>
            )}
          </div>
        )}
      </div>
      {save.error && <p className="mt-3 text-sm text-warn-700">{(save.error as Error).message}</p>}
    </Dialog>
  )
}
