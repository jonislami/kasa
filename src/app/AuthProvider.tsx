import { setLicense } from '@/lib/license'
import { isSefApp } from '@/lib/device'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase, supabaseConfigured } from '@/lib/supabase'
import { cacheOwnerChanged, forgetCache } from '@/lib/queryPersist'
import { getLink, pinLogin, PinLoginError } from '@/lib/deviceLink'
import type { BusinessType, Role } from '@/lib/business'

export interface Profile {
  id: string
  business_id: string
  role: Role
  full_name: string
  email: string | null
  active: boolean
  login_kind?: 'email' | 'pin'
  /** 0044: number of the worker in the business (ID on the fiscal coupon). */
  worker_no?: number | null
  /** SEF app: the role in the database when the panel shows the worker's screens (owner/manager signed in with PIN). */
  actual_role?: Role
}

export interface Business {
  id: string
  name: string
  type: BusinessType
  active: boolean
  city: string | null
  address: string | null
  nui: string | null
  vat_number: string | null
  phone?: string | null
  fiscal_number?: string | null
  /** 0029 (SEF): registration status, license, whether the apps may be installed. Absent on older databases. */
  status?: 'pending' | 'needs_info' | 'approved' | 'active' | 'rejected' | 'suspended'
  status_note?: string | null
  license?: {
    state: 'active' | 'expiring' | 'grace' | 'expired' | 'suspended' | 'cancelled'
    expires_on: string | null
    grace_until: string | null
    days_left: number | null
    max_devices: number
  }
  can_install?: boolean
}

export interface SessionContext {
  user_id: string
  is_platform_admin: boolean
  profile: Profile | null
  business: Business | null
  /** Set for an accountant account (migration 0012): how many clients and open invitations it has. */
  accountant?: { full_name: string; email: string; clients: number; invited: number } | null
  /** true when the server could not be reached and the last known context is used (offline start). */
  offline?: boolean
}

// Last known session context per user, so the till opens without internet.
const ctxKey = (userId: string) => `kasa.ctx.${userId}`

function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  return /fetch|network|load failed|timeout|ERR_INTERNET/i.test(String((e as { message?: string })?.message ?? e))
}

type Status = 'loading' | 'anonymous' | 'ready' | 'error'

interface AuthValue {
  status: Status
  session: Session | null
  ctx: SessionContext | null
  error: string | null
  signIn: (email: string, password: string, remember: boolean) => Promise<string | null>
  /** SEF app without internet: a worker whose PIN was checked on this device works with the last known data. */
  signInOffline: (userId: string, pin: string) => void
  /**
   * SEF app, till screen: another worker takes over with their PIN, without signing out first. Needs internet: the
   * server checks the PIN and the worker's access to this device's till, then the session becomes theirs.
   */
  switchWorker: (userId: string, pin: string) => Promise<void>
  signOut: () => Promise<void>
  refresh: () => void
}

const AuthContext = createContext<AuthValue | null>(null)

// "Më mbaj të kyçur" unchecked: the session lives only while this browser session lives.
const NO_REMEMBER_KEY = 'kasa.noRemember'
const ALIVE_KEY = 'kasa.alive'

/** The session kept by supabase-js in localStorage (also when its access token expired while there was no internet). */
function storedSession(): Session | null {
  try {
    const key = (supabase.auth as unknown as { storageKey?: string }).storageKey
    const raw = key ? localStorage.getItem(key) : null
    const s = raw ? (JSON.parse(raw) as Session) : null
    return s?.access_token && s.refresh_token && s.user?.id ? s : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionLoaded, setSessionLoaded] = useState(!supabaseConfigured)
  // SEF app without internet: the worker signed in with the PIN checked on this device (the PIN stays only in
  // memory, to get a real session as soon as the internet is back)
  const [offlineUser, setOfflineUser] = useState<{ userId: string; pin: string } | null>(null)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!supabaseConfigured) return
    let cancelled = false
    ;(async () => {
      const { data, error } = await supabase.auth.getSession()
      // Opened without internet after the access token expired: supabase-js cannot refresh it, but the session is
      // still in storage – work with it; it is refreshed when the internet is back.
      if (!data.session && error && isNetworkError(error)) {
        const kept = storedSession()
        if (kept && !cancelled) {
          setSession(kept)
          setSessionLoaded(true)
          return
        }
      }
      // (not on /fjalekalimi: there the session comes from the password link and must stay)
      if (data.session && localStorage.getItem(NO_REMEMBER_KEY) && !sessionStorage.getItem(ALIVE_KEY) && window.location.pathname !== '/fjalekalimi') {
        await supabase.auth.signOut({ scope: 'local' })
        localStorage.removeItem(NO_REMEMBER_KEY)
        if (!cancelled) setSession(null)
      } else if (!cancelled) {
        setSession(data.session)
      }
      if (!cancelled) setSessionLoaded(true)
    })()
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [])

  const userId = session?.user.id ?? offlineUser?.userId

  // Back online: an expired session kept offline is refreshed, an offline PIN sign-in becomes a real session.
  useEffect(() => {
    const onOnline = async () => {
      if (offlineUser) {
        const link = await getLink()
        if (!link) return
        try {
          await pinLogin(link, offlineUser.userId, offlineUser.pin)
          setOfflineUser(null)
          void queryClient.invalidateQueries({ queryKey: ['session-context'] })
        } catch (e) {
          // the PIN was changed or the worker removed meanwhile: back to the sign-in screen
          if (!isNetworkError(e) && !/lidhje/i.test((e as Error).message)) setOfflineUser(null)
        }
        return
      }
      const { data } = await supabase.auth.getSession()
      if (data.session) setSession(data.session)
    }
    window.addEventListener('online', onOnline)
    const t = window.setInterval(() => navigator.onLine && void onOnline(), 60_000)
    return () => {
      window.removeEventListener('online', onOnline)
      window.clearInterval(t)
    }
  }, [offlineUser, queryClient])

  // Another person signed in on this device: drop the previous person's cached screens.
  useEffect(() => {
    if (userId && cacheOwnerChanged(userId)) {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session-context' })
      void forgetCache()
    }
  }, [userId, queryClient])
  const ctxQuery = useQuery({
    queryKey: ['session-context', userId],
    networkMode: 'always', // falls back to the last known context offline
    enabled: Boolean(userId),
    staleTime: 5 * 60_000,
    // a till stays open for days: keep the license and the business status current
    refetchInterval: 30 * 60_000,
    retry: (count, e) => !isNetworkError(e) && count < 1,
    queryFn: async () => {
      // offline PIN sign-in (no session yet): only the context kept on this device
      if (!session) {
        const cached = localStorage.getItem(ctxKey(userId!))
        if (cached) return { ...(JSON.parse(cached) as SessionContext), offline: true }
        throw new Error('Pa internet: të dhënat e këtij punëtori nuk janë në këtë pajisje. Hyrja e parë kërkon internet.')
      }
      try {
        const { data, error } = await supabase.rpc('my_context')
        if (error) throw error
        try {
          localStorage.setItem(ctxKey(userId!), JSON.stringify(data))
        } catch {
          /* storage unavailable */
        }
        return data as SessionContext
      } catch (e) {
        if (isNetworkError(e)) {
          try {
            const cached = localStorage.getItem(ctxKey(userId!))
            if (cached) return { ...(JSON.parse(cached) as SessionContext), offline: true }
          } catch {
            /* fall through */
          }
        }
        throw e
      }
    },
  })

  // SEF license (0029): the till checks it before every sale.
  useEffect(() => {
    setLicense(ctxQuery.data?.business?.license)
  }, [ctxQuery.data?.business?.license])

  // Back online after an offline start: load the fresh context.
  useEffect(() => {
    if (!ctxQuery.data?.offline) return
    const onOnline = () => void queryClient.invalidateQueries({ queryKey: ['session-context'] })
    window.addEventListener('online', onOnline)
    const t = window.setInterval(onOnline, 60_000)
    return () => {
      window.removeEventListener('online', onOnline)
      window.clearInterval(t)
    }
  }, [ctxQuery.data?.offline, queryClient])

  const signIn = useCallback(async (email: string, password: string, remember: boolean) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) {
      if (/invalid login credentials/i.test(error.message)) return 'Email-i ose fjalëkalimi është gabim'
      if (/email not confirmed/i.test(error.message)) return 'Email-i nuk është konfirmuar'
      if (/fetch/i.test(error.message)) return 'Nuk ka lidhje me serverin'
      return error.message
    }
    if (remember) localStorage.removeItem(NO_REMEMBER_KEY)
    else localStorage.setItem(NO_REMEMBER_KEY, '1')
    sessionStorage.setItem(ALIVE_KEY, '1')
    // Best effort; not critical if the schema is not deployed yet.
    void supabase.rpc('log_action', { p_action: 'login', p_entity: 'auth', p_details: { method: 'password' } })
    return null
  }, [])

  const signInOffline = useCallback((uid: string, pin: string) => {
    setOfflineUser({ userId: uid, pin })
  }, [])

  const switchWorker = useCallback(
    async (uid: string, pin: string) => {
      const link = await getLink()
      if (!link) throw new PinLoginError('device', 'Kjo pajisje nuk është e lidhur me biznesin.')
      const from = session?.user.id ?? offlineUser?.userId ?? null
      await pinLogin(link, uid, pin)
      setOfflineUser(null)
      // the trail of who worked at this till and when (the new session writes it)
      void supabase.rpc('log_action', { p_action: 'worker_switch', p_entity: 'auth', p_entity_id: uid, p_details: { from, device_id: link.device_id } })
    },
    [session?.user.id, offlineUser?.userId],
  )

  const signOut = useCallback(async () => {
    setOfflineUser(null)
    // the SEF app keeps the worker's last context: it is what lets the worker sign in again without internet
    try {
      if (session?.user.id && !isSefApp) localStorage.removeItem(ctxKey(session.user.id))
    } catch {
      /* storage unavailable */
    }
    // Only this device: the same person may be signed in on another till or phone.
    await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
    queryClient.clear()
    await forgetCache()
  }, [queryClient, session?.user.id])

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['session-context'] })
  }, [queryClient])

  const value = useMemo<AuthValue>(() => {
    let status: Status
    if (!sessionLoaded) status = 'loading'
    else if (!session && !offlineUser) status = 'anonymous'
    else if (ctxQuery.isError) status = 'error'
    else if (!ctxQuery.data) status = 'loading'
    else status = 'ready'
    // The SEF app only sells and prints: owners and managers who sign in there with their PIN
    // get the worker's panel too (catalog, stock, users and reports are in the web app).
    let ctx = ctxQuery.data ?? null
    if (isSefApp && ctx?.profile && (ctx.profile.role === 'admin' || ctx.profile.role === 'manager'))
      ctx = { ...ctx, profile: { ...ctx.profile, role: 'worker', actual_role: ctx.profile.role } }
    return {
      status,
      session,
      ctx,
      error: ctxQuery.error ? (ctxQuery.error as Error).message : null,
      signIn,
      signInOffline,
      switchWorker,
      signOut,
      refresh,
    }
  }, [sessionLoaded, session, offlineUser, ctxQuery.data, ctxQuery.isError, ctxQuery.error, signIn, signInOffline, switchWorker, signOut, refresh])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}

/** Business + profile of a signed-in business user (guaranteed inside AuthGuard). */
export function useBusiness(): { business: Business; profile: Profile } {
  const { ctx } = useAuth()
  if (!ctx?.business || !ctx.profile) throw new Error('useBusiness outside a business session')
  return { business: ctx.business, profile: ctx.profile }
}
