import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { CalendarDays } from 'lucide-react'
import { cn } from '@/lib/cn'
import { inputClass } from './inputClass'

/**
 * Dates written day.month.year ("07.12.2026"), whatever language the browser or Windows is set to – the native
 * <input type="date"> shows the system's format (12/07/2026 on an English Windows). The value stays ISO
 * ("2026-12-07"), so the callers do not change; "month" mode is "12.2026" ↔ "2026-12".
 */

const pad = (n: number) => String(n).padStart(2, '0')
const validDay = (y: number, m: number, d: number) => {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))

/** "2026-12-07" → "07.12.2026"; "2026-12" → "12.2026"; anything else as it is. */
export function formatDayDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (d) return `${d[3]}.${d[2]}.${d[1]}`
  const m = /^(\d{4})-(\d{2})$/.exec(iso)
  return m ? `${m[2]}.${m[1]}` : iso
}

/**
 * A typed date → ISO: "7.12.2026", "07/12/2026", "7-12-26", "07122026", or ISO itself. "" for an empty field,
 * null when it is not a date.
 */
export function parseDayDate(text: string): string | null {
  const t = text.trim()
  if (!t) return ''
  let y: number, m: number, d: number
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  if (x) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])]
  else if ((x = /^(\d{1,2})[.\/\-\s](\d{1,2})[.\/\-\s](\d{4}|\d{2})\.?$/.exec(t))) [d, m, y] = [Number(x[1]), Number(x[2]), fullYear(x[3])]
  else if ((x = /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(t))) [d, m, y] = [Number(x[1]), Number(x[2]), fullYear(x[3])]
  else return null
  return validDay(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null
}

/** A typed month → "YYYY-MM": "12.2026", "12/26", "122026", or "2026-12". */
export function parseMonth(text: string): string | null {
  const t = text.trim()
  if (!t) return ''
  let x = /^(\d{4})-(\d{1,2})$/.exec(t)
  let y: number, m: number
  if (x) [y, m] = [Number(x[1]), Number(x[2])]
  else if ((x = /^(\d{1,2})[.\/\-\s](\d{4}|\d{2})$/.exec(t))) [m, y] = [Number(x[1]), fullYear(x[2])]
  else if ((x = /^(\d{2})(\d{4})$/.exec(t))) [m, y] = [Number(x[1]), Number(x[2])]
  else return null
  return validDay(y, m, 1) ? `${y}-${pad(m)}` : null
}

export interface DateInputProps {
  label?: ReactNode
  hint?: ReactNode
  error?: string | null
  labelRight?: ReactNode
  /** ISO value: "2026-12-07" (or "2026-12" with month). */
  value?: string | number | readonly string[]
  /** Called like an input's onChange, with the ISO value in target.value ("" when emptied). */
  onChange?: (e: ChangeEvent<HTMLInputElement>) => void
  month?: boolean
  min?: string | number
  max?: string | number
  disabled?: boolean
  required?: boolean
  autoFocus?: boolean
  id?: string
  className?: string
  placeholder?: string
  name?: string
  'aria-label'?: string
  title?: string
}

export function DateInput({ label, hint, error, labelRight, value, onChange, month, min, max, disabled, required, autoFocus, id, className, placeholder, name, title, ...aria }: DateInputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const iso = typeof value === 'string' ? value : ''
  const [text, setText] = useState(() => formatDayDate(iso))
  const [bad, setBad] = useState(false)
  const native = useRef<HTMLInputElement>(null)
  // the value this field sent last: when it comes back the text stays as typed
  const sent = useRef<string | null>(null)
  useEffect(() => {
    if (sent.current !== null && sent.current === iso) return
    sent.current = null
    setText(formatDayDate(iso))
    setBad(false)
  }, [iso])

  const parse = month ? parseMonth : parseDayDate
  const emit = (v: string) => {
    sent.current = v
    onChange?.({ target: { value: v, name }, currentTarget: { value: v, name } } as unknown as ChangeEvent<HTMLInputElement>)
  }
  const outOfRange = (v: string) => Boolean(v && ((min && v < String(min)) || (max && v > String(max))))

  return (
    <div className="flex flex-col gap-1.5">
      {(label || labelRight) && (
        <div className="flex items-center justify-between">
          {label && (
            <label htmlFor={inputId} className="text-[13px] font-medium text-[#344054]">
              {label}
            </label>
          )}
          {labelRight}
        </div>
      )}
      <div className="relative">
        <input
          id={inputId}
          name={name}
          title={title}
          aria-label={aria['aria-label']}
          inputMode="numeric"
          autoComplete="off"
          autoFocus={autoFocus}
          disabled={disabled}
          required={required}
          placeholder={placeholder ?? (month ? 'mm.vvvv' : 'dd.mm.vvvv')}
          value={text}
          aria-invalid={error || bad ? true : undefined}
          className={cn(inputClass, 'pr-11 tabular-nums', (error || bad) && 'border-warn-700', className)}
          onChange={(e) => {
            const t = e.target.value.replace(/[^\d.\/\-\s]/g, '')
            setText(t)
            const v = parse(t)
            // a complete date reaches the caller at once; a half-typed one waits
            if (v !== null && v !== iso && !outOfRange(v)) {
              setBad(false)
              emit(v)
            }
          }}
          onBlur={() => {
            const v = parse(text)
            if (v === null || outOfRange(v)) {
              setBad(true)
              return
            }
            setBad(false)
            sent.current = null
            setText(formatDayDate(v))
            if (v !== iso) emit(v)
          }}
          onKeyDown={(e) => {
            // Alt+↓ opens the calendar, as in a native date field
            if (e.key === 'ArrowDown' && e.altKey) native.current?.showPicker?.()
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Hap kalendarin"
          title="Kalendari"
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-muted hover:text-brand-600 disabled:opacity-50"
          onClick={() => {
            const n = native.current
            if (!n) return
            try {
              n.showPicker()
            } catch {
              n.focus()
              n.click()
            }
          }}
        >
          <CalendarDays className="h-[18px] w-[18px]" />
        </button>
        {/* the system calendar, opened by the button; it is never shown as a field */}
        <input
          ref={native}
          type={month ? 'month' : 'date'}
          tabIndex={-1}
          aria-hidden
          className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
          value={iso}
          min={min as string | undefined}
          max={max as string | undefined}
          onChange={(e) => {
            const v = e.target.value
            sent.current = null
            setText(formatDayDate(v))
            setBad(false)
            if (v !== iso) emit(v)
          }}
        />
      </div>
      {error ? (
        <p className="text-[13px] text-warn-700">{error}</p>
      ) : bad ? (
        <p className="text-[13px] text-warn-700">{month ? 'Shkruaje si muaj.vit, p.sh. 12.2026' : 'Shkruaje si dita.muaji.viti, p.sh. 07.12.2026'}</p>
      ) : hint ? (
        <p className="text-[13px] text-muted">{hint}</p>
      ) : null}
    </div>
  )
}
