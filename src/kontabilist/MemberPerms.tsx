// "Rolet dhe lejet" of an office member (0065): departments fill the permissions, then single permissions
// can be added or removed. "Qasje e plotë" = no restrictions (as before 0065).
import { ShieldCheck } from 'lucide-react'
import { cn } from '@/lib/cn'
import { DEPARTMENTS, PERM_AREAS, withViews, type Department, type Perm } from './perms'

export interface PermsValue {
  full: boolean
  departments: Department[]
  perms: Perm[]
}

export function permsValueOf(m: { departments?: string[] | null; perms?: string[] | null } | null): PermsValue {
  if (!m || !Array.isArray(m.perms)) return { full: true, departments: [], perms: [] }
  return { full: false, departments: (m.departments ?? []) as Department[], perms: withViews(m.perms) }
}

export function MemberPermsSection({ value, onChange }: { value: PermsValue; onChange: (v: PermsValue) => void }) {
  const set = new Set<string>(value.perms)

  const toggleDept = (d: Department, on: boolean) => {
    const deps = on ? [...value.departments, d] : value.departments.filter((x) => x !== d)
    const dept = DEPARTMENTS.find((x) => x.key === d)!
    let perms: Perm[]
    if (on) perms = withViews([...value.perms, ...dept.perms])
    else {
      // remove what only this department gave
      const kept = new Set(DEPARTMENTS.filter((x) => deps.includes(x.key)).flatMap((x) => x.perms))
      perms = value.perms.filter((p) => kept.has(p) || !dept.perms.includes(p))
    }
    onChange({ full: false, departments: deps, perms })
  }

  const togglePerm = (p: Perm, on: boolean) => {
    let perms = on ? withViews([...value.perms, p]) : value.perms.filter((x) => x !== p)
    // without "view" the actions of that area go too (sales.view off → issue/correct/email off)
    if (!on && p.endsWith('.view')) {
      const area = p.split('.')[0]
      perms = perms.filter((x) => x.split('.')[0] !== area)
    }
    onChange({ ...value, full: false, perms })
  }

  return (
    <div className="rounded-card border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <ShieldCheck className="h-4 w-4 text-brand-600" />
        <div className="flex-1 text-[15px] font-semibold">Rolet dhe lejet</div>
        <div className="flex gap-1.5">
          {[
            [true, 'Qasje e plotë'],
            [false, 'Sipas departamentit'],
          ].map(([v, l]) => (
            <button
              key={String(v)}
              type="button"
              onClick={() => onChange(v ? { full: true, departments: [], perms: [] } : { ...value, full: false })}
              className={cn('h-9 rounded-full border px-3.5 text-[13px] font-semibold', value.full === v ? 'border-brand-600 bg-brand-100 text-brand-600' : 'border-line bg-white text-muted')}
            >
              {l as string}
            </button>
          ))}
        </div>
      </div>
      {value.full ? (
        <p className="px-4 py-3 text-sm text-muted">Anëtari sheh dhe bën gjithçka që lejon roli i tij. Zgjidh "Sipas departamentit" për t'i kufizuar modulet dhe veprimet.</p>
      ) : (
        <div className="space-y-4 px-4 py-3">
          <div>
            <div className="mb-2 text-[13px] font-semibold text-muted">Departamenti (mund të jenë disa) – përzgjedh lejet e tij</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {DEPARTMENTS.map((d) => {
                const on = value.departments.includes(d.key)
                return (
                  <label key={d.key} className={cn('flex cursor-pointer gap-3 rounded-ctl border px-3 py-2.5', on ? 'border-brand-600 bg-brand-100/50' : 'border-line hover:bg-bg')}>
                    <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={on} onChange={(e) => toggleDept(d.key, e.target.checked)} />
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold text-ink">{d.label}</span>
                      <span className="block text-[12px] leading-snug text-muted">{d.help}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between text-[13px] font-semibold text-muted">
              <span>Lejet për veprim</span>
              <span className="font-normal tabular-nums">{value.perms.length} të zgjedhura</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {PERM_AREAS.map((a) => (
                <div key={a.area} className="rounded-ctl bg-[#F7F8FA] px-3 py-2.5">
                  <div className="mb-1 text-[12px] font-bold uppercase tracking-wide text-muted">{a.area}</div>
                  {a.perms.map((p) => (
                    <label key={p.key} className="flex cursor-pointer items-start gap-2 py-1 text-[13px] leading-snug">
                      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600" checked={set.has(p.key)} onChange={(e) => togglePerm(p.key, e.target.checked)} />
                      <span>{p.label}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
            {value.perms.length === 0 && <p className="mt-2 text-sm text-warn-700">Pa asnjë leje anëtari nuk sheh asnjë modul të kompanive.</p>}
          </div>
        </div>
      )}
    </div>
  )
}
