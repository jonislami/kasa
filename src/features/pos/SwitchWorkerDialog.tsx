import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, Delete, Lock, WifiOff } from 'lucide-react'
import { useAuth } from '@/app/AuthProvider'
import { Button, Dialog } from '@/components/ui'
import { cn } from '@/lib/cn'
import { fetchPinWorkers, getLink, PinLoginError, type PinWorker } from '@/lib/deviceLink'
import { syncQueue, unsentCount } from './offline'

const COLORS = ['bg-brand-600', 'bg-[#475467]', 'bg-[#A16207]', 'bg-[#7C3AED]', 'bg-[#BE123C]', 'bg-[#0F766E]']
const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join('')
const roleLabel = (w: PinWorker) => (w.locked ? 'I bllokuar' : w.role === 'worker' ? 'Punëtor' : w.role === 'manager' ? 'Menaxher' : 'Pronari')

const OFFLINE_TEXT = 'Ndërrimi i punëtorit kërkon internet. Pa internet: dil nga arka dhe hyr me PIN-in tënd.'

/**
 * "Ndërro punëtorin" (SEF till): the next worker picks their name and types their PIN; the till stays open and every
 * new sale is theirs. The server checks the PIN and the worker's access to this device's till. Not with an open
 * coupon, and not while sales made offline wait to be sent (they would go out under the new worker's name).
 */
export function SwitchWorkerDialog({ open, onClose, currentId, cartOpen }: { open: boolean; onClose: () => void; currentId: string; cartOpen: boolean }) {
  const { switchWorker } = useAuth()
  const [workers, setWorkers] = useState<PinWorker[] | null>(null)
  const [selected, setSelected] = useState<PinWorker | null>(null)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blocked, setBlocked] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setWorkers(null)
    setSelected(null)
    setPin('')
    setError(null)
    setBlocked(null)
    if (cartOpen) return
    let alive = true
    void (async () => {
      try {
        const link = await getLink()
        if (!link) throw new PinLoginError('device', 'Kjo pajisje nuk është e lidhur me biznesin.')
        // the workers who may use this till (the server filters by the till's access list)
        const r = await fetchPinWorkers(link)
        if (!alive) return
        if (r.offline) {
          setBlocked(OFFLINE_TEXT)
          return
        }
        setWorkers(r.workers.filter((w) => w.has_pin && w.id !== currentId))
        // sales kept offline go out now, under the worker who made them
        await syncQueue().catch(() => undefined)
        if (alive && unsentCount() > 0) setBlocked(unsentText(unsentCount()))
      } catch (e) {
        if (alive) setBlocked(e instanceof PinLoginError && e.code === 'network' ? OFFLINE_TEXT : (e as Error).message)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, cartOpen, currentId])

  const submit = useCallback(
    async (code: string) => {
      if (!selected || busy) return
      setBusy(true)
      setError(null)
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) throw new PinLoginError('network', OFFLINE_TEXT)
        if (unsentCount() > 0) {
          await syncQueue().catch(() => undefined)
          if (unsentCount() > 0) throw new Error(unsentText(unsentCount()))
        }
        await switchWorker(selected.id, code)
        // the session is the new worker's now: the till opens again in their name
        onClose()
      } catch (e) {
        setPin('')
        setError(e instanceof PinLoginError && e.code === 'network' ? OFFLINE_TEXT : (e as Error).message)
        if (e instanceof PinLoginError && e.code === 'locked') setWorkers((ws) => ws?.map((w) => (w.id === selected.id ? { ...w, locked: true } : w)) ?? null)
      } finally {
        setBusy(false)
      }
    },
    [selected, busy, switchWorker, onClose],
  )

  const press = useCallback(
    (d: string) => {
      if (busy || pin.length >= 4) return
      setError(null)
      const next = pin + d
      setPin(next)
      if (next.length === 4) void submit(next)
    },
    [busy, pin, submit],
  )

  // physical keyboard on the PIN pad: digits and Backspace (Escape closes the window)
  useEffect(() => {
    if (!open || !selected) return
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) {
        e.preventDefault()
        press(e.key)
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        setPin((p) => p.slice(0, -1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, selected, press])

  let body: React.ReactNode
  if (cartOpen) {
    body = (
      <div className="flex flex-col gap-4">
        <p className="rounded-ctl bg-amber-100 px-4 py-3 text-[15px] text-amber-700">
          Ke një kupon të hapur. Përfundoje (Paguaj), ruaje në pritje ose pastroje, pastaj ndërro punëtorin.
        </p>
        <Button size="lg" block onClick={onClose}>
          Në rregull
        </Button>
      </div>
    )
  } else if (blocked) {
    body = (
      <div className="flex flex-col gap-4">
        <p className="flex items-start gap-2 rounded-ctl bg-amber-100 px-4 py-3 text-[15px] text-amber-700">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
          {blocked}
        </p>
        <Button size="lg" variant="secondary" block onClick={onClose}>
          Mbyll
        </Button>
      </div>
    )
  } else if (!selected) {
    body =
      workers === null ? (
        <p className="py-8 text-center text-muted">Duke ngarkuar…</p>
      ) : workers.length === 0 ? (
        <p className="rounded-card border border-line bg-white p-5 text-sm text-muted">Nuk ka punëtor tjetër me PIN dhe qasje në këtë arkë.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2.5">
          {workers.map((w, i) => (
            <li key={w.id}>
              <button
                type="button"
                disabled={w.locked}
                onClick={() => {
                  setSelected(w)
                  setPin('')
                  setError(null)
                }}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-card border border-line bg-white p-3 text-left hover:border-brand-600 disabled:opacity-50"
              >
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white', COLORS[i % COLORS.length])}>{initials(w.full_name)}</span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{w.full_name}</span>
                  <span className="block text-xs text-muted">{roleLabel(w)}</span>
                </span>
                {w.locked && <Lock className="ml-auto h-4 w-4 text-warn-700" />}
              </button>
            </li>
          ))}
        </ul>
      )
  } else {
    body = (
      <div>
        <button
          type="button"
          onClick={() => {
            setSelected(null)
            setPin('')
            setError(null)
          }}
          className="mb-3 flex min-h-[44px] items-center gap-1 text-sm font-semibold text-brand-600"
        >
          <ChevronLeft className="h-4 w-4" /> Zgjidh tjetër
        </button>
        <div className="text-center">
          <div className="text-[20px] font-semibold tracking-[-0.015em]">{selected.full_name}</div>
          <div className="text-sm text-muted">Shkruaj PIN-in 4-shifror</div>
          <div className="mt-5 flex justify-center gap-3" aria-label={`${pin.length} nga 4 shifra`}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={cn('h-4 w-4 rounded-full border-2', i < pin.length ? 'border-brand-600 bg-brand-600' : 'border-field')} />
            ))}
          </div>
          <div className="mt-3 min-h-[44px] text-sm text-warn-700">{busy ? <span className="text-muted">Duke ndërruar…</span> : error}</div>
        </div>
        <div className="mx-auto grid max-w-[300px] grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <Key key={d} onClick={() => press(d)} disabled={busy}>
              {d}
            </Key>
          ))}
          <span />
          <Key onClick={() => press('0')} disabled={busy}>
            0
          </Key>
          <Key onClick={() => setPin((p) => p.slice(0, -1))} disabled={busy} label="Fshi">
            <Delete className="h-6 w-6" />
          </Key>
        </div>
      </div>
    )
  }

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title="Ndërro punëtorin" subtitle="Punëtori tjetër vazhdon në këtë arkë me PIN-in e vet." width="md:max-w-[460px]">
      {body}
    </Dialog>
  )
}

function unsentText(n: number): string {
  return `${n === 1 ? 'Një shitje' : `${n} shitje`} pa internet ende pa u dërguar. Ndërrimi bëhet kur të dërgohen, që të mbeten në emër të punëtorit që i bëri.`
}

function Key({ children, onClick, disabled, label }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-[64px] items-center justify-center rounded-2xl border border-line bg-white text-[26px] font-semibold active:bg-brand-100 disabled:opacity-60"
    >
      {children}
    </button>
  )
}
